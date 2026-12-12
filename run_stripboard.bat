@echo off
cd /d "%~dp0"
cargo run --locked --manifest-path src-tauri/Cargo.toml
if errorlevel 1 pause
