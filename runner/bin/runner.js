#!/usr/bin/env node

const { main } = require('../src/cli');

main(process.argv)
  .then((code) => {
    process.exit(code);
  })
  .catch((err) => {
    console.error(`[blueops-runner] Error: ${err.message}`);
    process.exit(1);
  });
