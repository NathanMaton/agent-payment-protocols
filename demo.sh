#!/bin/bash
# Run all three payment protocol demos sequentially

echo ""
echo "████████████████████████████████████████████████████"
echo "  PAYMENTS PROTOCOL DEMO: x402 + MPP + AP2"
echo "████████████████████████████████████████████████████"

# x402
echo ""
node x402/server.js &
X402_PID=$!
sleep 0.5
node x402/client.js
kill $X402_PID 2>/dev/null
sleep 0.5

# MPP
echo ""
node mpp/server.js &
MPP_PID=$!
sleep 0.5
node mpp/client.js
kill $MPP_PID 2>/dev/null
sleep 0.5

# AP2
echo ""
node ap2/server.js &
AP2_PID=$!
sleep 0.5
node ap2/client.js
kill $AP2_PID 2>/dev/null

echo ""
echo "Done. See README.md for protocol comparison."
