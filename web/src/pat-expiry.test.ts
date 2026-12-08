import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPatExpiry, patDaysLeft, patLabel, patReminderDays, savePatExpiry } from "./pat-expiry.ts";

const at = (s: string) => new Date(`${s}T10:00:00`);

test("權杖還有幾天到期：今天是 0、過期是負的；月底、跨年也對", () => {
  assert.equal(patDaysLeft("2027-01-05", at("2026-12-29")), 7);
  assert.equal(patDaysLeft("2027-01-05", at("2027-01-05")), 0);
  assert.equal(patDaysLeft("2027-01-05", at("2027-01-07")), -2);
  assert.equal(patDaysLeft("2027-03-01", at("2027-02-28")), 1);
  assert.equal(patDaysLeft("", at("2027-01-05")), null);
  assert.equal(patDaysLeft("2027/1/5", at("2027-01-05")), null);
});

test("到期前 7 天起才提醒，過期之後一直提醒", () => {
  assert.equal(patReminderDays("2027-01-05", at("2026-12-28")), null);
  assert.equal(patReminderDays("2027-01-05", at("2026-12-29")), 7);
  assert.equal(patReminderDays("2027-01-05", at("2027-01-20")), -15);
  assert.equal(patReminderDays("", at("2027-01-05")), null);
});

test("提醒的字", () => {
  assert.equal(patLabel(0), "今天到期");
  assert.equal(patLabel(1), "明天到期");
  assert.equal(patLabel(3), "3 天後到期");
  assert.equal(patLabel(-2), "過期 2 天");
});

test("到期日依伺服器網址分開記；空字串清掉", () => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  try {
    savePatExpiry("https://ado.test/tfs/DefaultCollection", "2027-01-05");
    assert.equal(loadPatExpiry("https://ado.test/tfs/DefaultCollection"), "2027-01-05");
    assert.equal(loadPatExpiry("https://tfs/Other"), "");
    assert.equal(loadPatExpiry(undefined), "");
    savePatExpiry("https://ado.test/tfs/DefaultCollection", "");
    assert.equal(loadPatExpiry("https://ado.test/tfs/DefaultCollection"), "");
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});
