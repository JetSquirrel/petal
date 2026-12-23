//! The RESP client against a scripted server: signing in, every kind of reply, errors, and a lost connection.

use super::imp;
use futures::executor::block_on;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread::JoinHandle;

/// A server that takes `scripts.len()` connections in turn, and on each expects and answers the exchanges in order.
fn serve(scripts: Vec<Vec<(&'static str, &'static str)>>) -> (u16, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = std::thread::spawn(move || {
        for script in scripts {
            let (mut socket, _) = listener.accept().unwrap();
            for (request, reply) in script {
                let mut got = vec![0; request.len()];
                socket.read_exact(&mut got).unwrap();
                assert_eq!(String::from_utf8(got).unwrap(), request);
                socket.write_all(reply.as_bytes()).unwrap();
            }
        }
    });
    (port, server)
}

fn connect(port: u16, user: &str, password: &str) -> Result<std::sync::Arc<imp::Client>, String> {
    block_on(imp::connect("127.0.0.1".into(), port, false, user.into(), password.into()))
}

const PING: (&str, &str) = ("*1\r\n$4\r\nPING\r\n", "+PONG\r\n");
const X: &str = "*1\r\n$1\r\nX\r\n";

#[test]
fn signs_in_and_reads_every_kind_of_reply() {
    let (port, server) = serve(vec![vec![
        ("*3\r\n$4\r\nAUTH\r\n$3\r\nada\r\n$2\r\npw\r\n", "+OK\r\n"),
        ("*2\r\n$1\r\nG\r\n$3\r\n\u{20ac}\r\n", "*6\r\n:7\r\n:9223372036854775807\r\n$4\r\na\r\nb\r\n$-1\r\n*-1\r\n*1\r\n+ok\r\n"),
    ]]);
    let client = connect(port, "ada", "pw").unwrap();
    let reply = block_on(imp::command(client, "[\"G\",\"\u{20ac}\"]".into())).unwrap();
    assert_eq!(reply, r#"[7,"9223372036854775807","a\r\nb",null,null,["ok"]]"#);
    server.join().unwrap();
}

#[test]
fn a_wrong_password_fails_the_connection() {
    let (port, server) = serve(vec![vec![("*2\r\n$4\r\nAUTH\r\n$2\r\nno\r\n", "-WRONGPASS invalid username-password pair\r\n")]]);
    assert_eq!(connect(port, "", "no").err().unwrap(), "WRONGPASS invalid username-password pair");
    server.join().unwrap();
}

#[test]
fn an_error_inside_a_reply_is_the_commands_and_the_connection_goes_on() {
    let (port, server) = serve(vec![vec![PING, (X, "*2\r\n*1\r\n:1\r\n-Division by zero\r\n"), (X, ":2\r\n")]]);
    let client = connect(port, "", "").unwrap();
    assert_eq!(block_on(imp::command(client.clone(), r#"["X"]"#.into())).unwrap_err(), "Division by zero");
    assert_eq!(block_on(imp::command(client, r#"["X"]"#.into())).unwrap(), "2");
    server.join().unwrap();
}

#[test]
fn a_lost_connection_is_reported_and_the_next_command_opens_another() {
    let (port, server) = serve(vec![vec![PING, (X, "$10\r\nhalf")], vec![PING, (X, ":3\r\n")]]);
    let client = connect(port, "", "").unwrap();
    assert_eq!(block_on(imp::command(client.clone(), r#"["X"]"#.into())).unwrap_err(), "The server closed the connection.");
    assert_eq!(block_on(imp::command(client, r#"["X"]"#.into())).unwrap(), "3");
    server.join().unwrap();
}

#[test]
fn a_server_of_another_protocol_is_told_apart() {
    let (port, server) = serve(vec![vec![(PING.0, "HTTP/1.1 400 Bad Request\r\n\r\n")]]);
    assert!(connect(port, "", "").err().unwrap().starts_with("This isn't a Redis or FalkorDB server"));
    server.join().unwrap();
}
