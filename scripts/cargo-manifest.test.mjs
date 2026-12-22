import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const manifest = readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');

test('cargo tauri dev knows which binary to run', () => {
  // The CLI calls a bare `cargo run`, which refuses to choose between the app and zwotrainer-mcp.
  const pkg = manifest.match(/^\[package\]$([\s\S]*?)^\[/m)[1];
  assert.match(pkg, /^default-run = "zwotrainer"$/m);
});
