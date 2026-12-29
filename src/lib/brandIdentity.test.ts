import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUNDLE_SCHEMA } from "./plans";

// Notegami v1.3 renamed the app, but every place user data lives keeps its old name,
// so an existing install, its Keychain items and its old backups and plan files keep working.
const root = new URL("../../", import.meta.url);
const file = (p: string) => readFileSync(new URL(p, root), "utf8");

describe("identifiers that keep existing data reachable after the rename", () => {
  it("keeps the bundle identifier, which decides the data folder and the WebKit storage", () => {
    const conf = JSON.parse(file("src-tauri/tauri.conf.json"));
    expect(conf.identifier).toBe("com.perch.app");
    expect(conf.productName).toBe("Notegami");
  });

  it("keeps the updater public key and endpoint", () => {
    const { updater } = JSON.parse(file("src-tauri/tauri.conf.json")).plugins;
    expect(updater.pubkey).toBe("dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDk2QTM1MTQyQUYwMzdCMUIKUldRYmV3T3ZRbEdqbGo0c093MThrSnErTGZCNS9yYkYxVS9tOFVrN3pFYkZaR1pic1ZlYnM0Rm0K");
    expect(updater.endpoints).toEqual(["https://github.com/x77jh8gvrn-alt/perch/releases/latest/download/latest.json"]);
  });

  it("keeps the database file name and the Keychain service", () => {
    expect(file("src-tauri/src/lib.rs")).toContain('p.join("perch.db")');
    expect(file("src-tauri/src/cli.rs")).toContain('.join("com.perch.app").join("perch.db")');
    expect(file("src-tauri/src/secrets.rs")).toContain('const SERVICE: &str = "com.perch.app";');
  });

  it("keeps the localStorage prefix and the browser events", () => {
    expect(file("src/lib/storage.ts")).toContain('const LS_PREFIX = "perch:";');
  });

  it("keeps the plan and backup format identifiers, so old files still import", () => {
    expect(BUNDLE_SCHEMA).toBe("perch.plan.v1");
    expect(file("src-tauri/src/plans.rs")).toContain('pub const BUNDLE_SCHEMA: &str = "perch.plan.v1";');
    expect(file("src-tauri/src/db.rs")).toContain('map.insert("app".into(), Value::String("perch".into()));');
    expect(file("src/lib/storage.ts")).toContain('app: "perch"');
  });

  it("ships both command-line names", () => {
    const cargo = file("src-tauri/Cargo.toml");
    expect(cargo).toContain('name = "notegami-cli"');
    expect(cargo).toContain('name = "perch-cli"');
  });
});
