# Development server on an IP address, as "localhost" is often taken by another program.
# Another address:  just dev 192.168.1.20
dev host="127.0.0.1":
    npm run dev -- --host {{host}}

# Rebuild the statistics library for the browser (needs Rust with the wasm32-unknown-unknown target).
wasm:
    cd rust/binfire-stats && cargo build --release --target wasm32-unknown-unknown
    cp rust/binfire-stats/target/wasm32-unknown-unknown/release/binfire_stats.wasm src/lib/stats/binfire_stats.wasm

# The Rust tests, including the comparisons with R.
test-stats:
    cd rust/binfire-stats && cargo test --release
