//! notegami-cli: local command-line agent bridge for Notegami.

fn main() {
    let mut all = std::env::args();
    let program = all.next().unwrap_or_default();
    let program = std::path::Path::new(&program).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let args: Vec<String> = all.collect();
    let (out, code) = perch_lib::cli::run_cli_as(&program, &args);
    if code == 0 {
        print!("{out}");
    } else {
        eprint!("{out}");
    }
    std::process::exit(code);
}
