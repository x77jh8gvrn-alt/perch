//! perch-cli: local command-line agent bridge for Perch.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (out, code) = perch_lib::cli::run_cli(&args);
    if code == 0 {
        print!("{out}");
    } else {
        eprint!("{out}");
    }
    std::process::exit(code);
}
