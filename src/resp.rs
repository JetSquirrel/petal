//! RESP, the protocol of Redis and so of FalkorDB, for TSX: `new RespClient()`, then `connect` and `command`.
//! TSX can't open a TCP socket. A reply comes back as JSON: strings, integers (as text past 2^53, where a JSON
//! number would lose digits), arrays and null. What a reply means is TSX's to say (`graph/falkordb.ts`).

use nsh_core::prelude::*;

#[cfg(not(target_arch = "wasm32"))]
mod imp {
    use crate::runtime::runtime;
    use serde_json::{Value as Json, json};
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::Arc;
    use std::time::Duration;
    use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
    use tokio::net::TcpStream;
    use tokio::sync::Mutex;
    use tokio_rustls::TlsConnector;
    use tokio_rustls::rustls::{ClientConfig, RootCertStore, crypto::ring, pki_types::ServerName};

    const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
    const COMMAND_TIMEOUT: Duration = Duration::from_secs(60);
    /// The longest string a Redis server sends.
    const MAX_BULK: usize = 512 * 1024 * 1024;
    const MAX_DEPTH: usize = 64;

    trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
    impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}
    type Conn = BufReader<Box<dyn Io>>;

    /// Why a command failed: the server said so, or the connection can't be used any more.
    enum Failure {
        Server(String),
        Connection(String),
    }

    impl From<std::io::Error> for Failure {
        fn from(e: std::io::Error) -> Self {
            Failure::Connection(format!("The connection was lost: {e}"))
        }
    }

    pub struct Client {
        host: String,
        port: u16,
        tls: bool,
        user: String,
        password: String,
        /// Taken out while a command runs, and put back once its reply is read whole: a connection given up
        /// halfway (a timeout, an error) is dropped, and the next command opens another.
        conn: Mutex<Option<Conn>>,
    }

    impl Client {
        async fn open(&self) -> Result<Conn, String> {
            let host = self.host.trim_matches(['[', ']']);
            let at = format!("{}:{}", self.host, self.port);
            let tcp = TcpStream::connect((host, self.port)).await.map_err(|e| format!("Couldn't reach {at}: {e}"))?;
            tcp.set_nodelay(true).ok();
            let io: Box<dyn Io> = if self.tls {
                let mut roots = RootCertStore::empty();
                roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
                // Deprecated for having no post-quantum key exchange. It is the provider neo4rs brings; the
                // other, aws-lc-rs, would add a C library to every build.
                #[allow(deprecated)]
                let provider = ring::default_provider();
                let config = ClientConfig::builder_with_provider(Arc::new(provider))
                    .with_safe_default_protocol_versions()
                    .map_err(|e| e.to_string())?
                    .with_root_certificates(roots)
                    .with_no_client_auth();
                let name = ServerName::try_from(host.to_string()).map_err(|e| e.to_string())?;
                Box::new(TlsConnector::from(Arc::new(config)).connect(name, tcp).await.map_err(|e| format!("TLS failed: {e}"))?)
            } else {
                Box::new(tcp)
            };
            let mut conn = BufReader::new(io);
            let hello: Vec<&str> = match (self.user.as_str(), self.password.as_str()) {
                ("", "") => vec!["PING"],
                ("", password) => vec!["AUTH", password],
                (user, password) => vec!["AUTH", user, password],
            };
            match exchange(&mut conn, &hello).await {
                Ok(_) => Ok(conn),
                Err(Failure::Server(e) | Failure::Connection(e)) => Err(e),
            }
        }

        async fn command(&self, args: &[String]) -> Result<Json, String> {
            let mut slot = self.conn.lock().await;
            let mut conn = match slot.take() {
                Some(conn) => conn,
                None => self.open().await?,
            };
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            match exchange(&mut conn, &args).await {
                Ok(reply) => {
                    *slot = Some(conn);
                    Ok(reply)
                }
                Err(Failure::Server(e)) => {
                    *slot = Some(conn);
                    Err(e)
                }
                Err(Failure::Connection(e)) => Err(e),
            }
        }
    }

    /// Sends a command and reads its reply whole, errors inside it included.
    async fn exchange(conn: &mut Conn, args: &[&str]) -> Result<Json, Failure> {
        let mut out = format!("*{}\r\n", args.len()).into_bytes();
        for a in args {
            out.extend_from_slice(format!("${}\r\n", a.len()).as_bytes());
            out.extend_from_slice(a.as_bytes());
            out.extend_from_slice(b"\r\n");
        }
        conn.write_all(&out).await?;
        conn.flush().await?;
        let mut error = None;
        let reply = read(conn, &mut error, 0).await?;
        match error {
            Some(e) => Err(Failure::Server(e)),
            None => Ok(reply),
        }
    }

    fn bad(what: &str) -> Failure {
        Failure::Connection(format!("This isn't a Redis or FalkorDB server ({what})."))
    }

    type Reading<'a> = Pin<Box<dyn Future<Output = Result<Json, Failure>> + Send + 'a>>;

    fn read<'a>(conn: &'a mut Conn, error: &'a mut Option<String>, depth: usize) -> Reading<'a> {
        Box::pin(async move {
            if depth > MAX_DEPTH {
                return Err(bad("a reply nested too deep"));
            }
            let mut line = Vec::new();
            // A line is a length, a number or a message: a server that never ends one isn't Redis.
            (&mut *conn).take(64 * 1024).read_until(b'\n', &mut line).await?;
            if line.is_empty() {
                return Err(Failure::Connection("The server closed the connection.".into()));
            }
            let Some(line) = line.strip_suffix(b"\r\n") else { return Err(bad("an unfinished line")) };
            let (kind, rest) = line.split_first().ok_or_else(|| bad("an empty line"))?;
            let rest = String::from_utf8_lossy(rest).into_owned();
            let number = || rest.parse::<i64>().map_err(|_| bad("a length that isn't a number"));
            match kind {
                b'+' => Ok(Json::String(rest)),
                b'-' => {
                    error.get_or_insert(rest);
                    Ok(Json::Null)
                }
                b':' => {
                    let n = number()?;
                    Ok(if n.unsigned_abs() < (1 << 53) { json!(n) } else { json!(n.to_string()) })
                }
                b'$' => {
                    let Ok(len) = usize::try_from(number()?) else { return Ok(Json::Null) };
                    if len > MAX_BULK {
                        return Err(bad("a string that is too long"));
                    }
                    let mut bytes = Vec::new();
                    (&mut *conn).take(len as u64 + 2).read_to_end(&mut bytes).await?;
                    if bytes.len() != len + 2 {
                        return Err(Failure::Connection("The server closed the connection.".into()));
                    }
                    bytes.truncate(len);
                    Ok(Json::String(String::from_utf8_lossy(&bytes).into_owned()))
                }
                b'*' => {
                    let len = number()?;
                    if len < 0 {
                        return Ok(Json::Null);
                    }
                    let mut items = Vec::new();
                    for _ in 0..len {
                        items.push(read(conn, error, depth + 1).await?);
                    }
                    Ok(Json::Array(items))
                }
                _ => Err(bad("an unknown kind of reply")),
            }
        })
    }

    async fn on_runtime<T: Send + 'static>(limit: Duration, work: impl Future<Output = Result<T, String>> + Send + 'static) -> Result<T, String> {
        let task = runtime().spawn(async move {
            tokio::time::timeout(limit, work)
                .await
                .unwrap_or_else(|_| Err(format!("The database didn't answer within {} seconds.", limit.as_secs())))
        });
        task.await.map_err(|e| format!("The task failed: {e}"))?
    }

    pub async fn connect(host: String, port: u16, tls: bool, user: String, password: String) -> Result<Arc<Client>, String> {
        on_runtime(CONNECT_TIMEOUT, async move {
            let client = Client { host, port, tls, user, password, conn: Mutex::new(None) };
            let conn = client.open().await?;
            *client.conn.lock().await = Some(conn);
            Ok(Arc::new(client))
        })
        .await
    }

    pub async fn command(client: Arc<Client>, args: String) -> Result<String, String> {
        let args: Vec<String> = serde_json::from_str(&args).map_err(|e| format!("bad command: {e}"))?;
        on_runtime(COMMAND_TIMEOUT, async move { client.command(&args).await.map(|reply| reply.to_string()) }).await
    }
}

#[cfg(target_arch = "wasm32")]
mod imp {
    use std::sync::Arc;
    pub struct Client;
    const UNAVAILABLE: &str = "FalkorDB connections need the desktop version of Petal.";
    pub async fn connect(_: String, _: u16, _: bool, _: String, _: String) -> Result<Arc<Client>, String> {
        Err(UNAVAILABLE.into())
    }
    pub async fn command(_: Arc<Client>, _: String) -> Result<String, String> {
        Err(UNAVAILABLE.into())
    }
}

/// A connection to a server that speaks RESP: FalkorDB.
#[class]
pub struct RespClient {
    client: Option<std::sync::Arc<imp::Client>>,
}

#[class]
impl RespClient {
    /// A client that is not connected yet: call `connect`.
    pub fn new() -> Self {
        RespClient { client: None }
    }

    /// Connects to `host:port`, over TLS if `tls`, and signs in as `user` (`""`: the default user) when there
    /// is a user or a password.
    pub async fn connect(this: Instance<RespClient>, host: String, port: u32, tls: bool, user: String, password: String) -> Result<(), String> {
        let port = u16::try_from(port).map_err(|_| "The port is out of range.")?;
        let client = imp::connect(host, port, tls, user, password).await?;
        this.with_mut(|c| c.client = Some(client));
        Ok(())
    }

    /// Runs one command, a JSON array of strings, and resolves with its reply as JSON.
    pub async fn command(this: Instance<RespClient>, args: String) -> Result<String, String> {
        let client = this.with(|c| c.client.clone()).ok_or("Not connected.")?;
        imp::command(client, args).await
    }

    /// Closes the connection.
    pub fn close(&mut self) {
        self.client = None;
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
#[path = "resp_tests.rs"]
mod tests;
