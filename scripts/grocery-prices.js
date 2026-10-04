#!/usr/bin/env node

import { PriceArchive } from "../src/archive.js";
import { JsonlObservationRepository } from "../src/repository.js";

const [command = "help", ...args] = process.argv.slice(2);

function option(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
}

function printHelp() {
  console.log(`Usage:
  grocery-prices history <product-id> [--store STORE_ID]
  grocery-prices product <product-id>

All commands read data/prices.jsonl unless --file specifies another archive.
history returns observed price history for one product. product returns
content-addressed product revisions, such as a changed title, image, size,
or description.

feed, ongoing, and stats are retired. Deal signals are served from the
projection, not this CLI.`);
}

const file = option("--file", "data/prices.jsonl");
const archive = new PriceArchive(new JsonlObservationRepository(file));

if (command === "help" || command === "--help" || command === "-h") {
  printHelp();
} else if (command === "history") {
  const productId = args[0];
  if (!productId || productId.startsWith("--")) throw new Error("Provide a product ID");
  console.log(JSON.stringify(await archive.history({
    productId,
    storeId: option("--store"),
  }), null, 2));
} else if (command === "product") {
  const productId = args[0];
  if (!productId || productId.startsWith("--")) throw new Error("Provide a product ID");
  console.log(JSON.stringify(await archive.productHistory(productId), null, 2));
} else {
  printHelp();
  process.exitCode = 1;
}
