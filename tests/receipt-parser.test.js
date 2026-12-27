const test = require("node:test");
const assert = require("node:assert/strict");
const { parseReceipt } = require("../receipt-parser.js");

test("extracts all receipt fields and normalizes New Zealand date and time", () => {
  const parsed = parseReceipt(`Espresso Studio by Fushoken
6/82 Cashel Street, Riverside, Christchurch
GST No: 124-508-924
Date: 07/09/2025
Time: 11:32 AM
TOTAL NZD $35.50`);

  assert.deepEqual(parsed, {
    amount: 35.5,
    merchant: "Espresso Studio by Fushoken",
    gst: "124-508-924",
    adress: "6/82 Cashel Street, Riverside, Christchurch",
    time: "1132",
    date: "20250907"
  });
});

test("handles a total on the following line and leaves absent fields empty", () => {
  const parsed = parseReceipt(`Cafe Example
2025-09-07
Total
$12.00`);

  assert.equal(parsed.amount, 12);
  assert.equal(parsed.date, "20250907");
  assert.equal(parsed.gst, "");
  assert.equal(parsed.adress, "");
  assert.equal(parsed.time, "");
});

test("normalizes afternoon time to 24-hour HHMM", () => {
  assert.equal(parseReceipt("Market\nTime: 1:32 PM").time, "1332");
});

test("does not accept an invalid calendar date", () => {
  assert.equal(parseReceipt("Market\nDate: 31/02/2025").date, "");
});

test("parses the compact date format used by the receipt payload", () => {
  assert.equal(parseReceipt("Market\nDate: 20250907\nTime: 1132").date, "20250907");
  assert.equal(parseReceipt("Market\nDate: 20250907\nTime: 1132").time, "1132");
});
