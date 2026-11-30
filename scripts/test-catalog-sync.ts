import assert from "node:assert/strict";
import { changedProductFields, retryCatalogWrite, syncErrorMessage } from "../helper/catalogSync";

const noWait = async () => {};
let attempts = 0;
const recovered = await retryCatalogWrite(async () => {
  attempts++;
  return { error: attempts === 1 ? { message: "TypeError: Failed to fetch" } : null };
}, noWait);
assert.equal(recovered.error, null);
assert.equal(attempts, 2, "A network error returned by Supabase must retry once");

attempts = 0;
await retryCatalogWrite(async () => {
  attempts++;
  if (attempts === 1) throw new TypeError("Failed to fetch");
  return { error: null };
}, noWait);
assert.equal(attempts, 2, "Thrown network errors must also retry");

attempts = 0;
const unavailable = await retryCatalogWrite(async () => {
  attempts++;
  return { error: { message: "TypeError: Failed to fetch" }, status: 0 };
}, noWait);
assert.equal(attempts, 2, "A persistent outage must stop after two attempts");
assert.match(syncErrorMessage(unavailable.error), /No se pudo confirmar el guardado/);
assert.match(syncErrorMessage(unavailable.error), /Conserva el formulario/);

for (const error of [
  { message: "new row violates row-level security policy", code: "42501" },
  { message: "JWT expired", code: "PGRST301" },
  { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
  { message: "AbortError: The operation was aborted" },
]) {
  attempts = 0;
  const result = await retryCatalogWrite(async () => { attempts++; return { error }; }, noWait);
  assert.equal(attempts, 1, `Do not retry ${error.message}`);
  assert.equal(result.error, error);
}
assert.match(syncErrorMessage({ message: "JWT expired", code: "PGRST301" }), /sesión expiró/);

// A lost response may follow a successful commit: resending fixed values must
// leave the product hidden rather than toggle it back to visible.
let hidden = false;
attempts = 0;
await retryCatalogWrite(async () => {
  hidden = true;
  attempts++;
  return { error: attempts === 1 ? { message: "Load failed" } : null };
}, noWait);
assert.equal(hidden, true);
assert.equal(attempts, 2);

const previous = { id: "product", business_id: "owner", name: "Zapatos", hidden: false, image_url: "x".repeat(100000), categories: ["Calzado"], wholesale_price: 15 };
assert.deepEqual(changedProductFields(previous, { ...previous, hidden: true }), { hidden: true });
assert.deepEqual(changedProductFields(previous, { ...previous, id: "other", business_id: "other", name: "Botas", wholesale_price: null }), { name: "Botas", wholesale_price: null });
assert.deepEqual(changedProductFields(previous, { ...previous, categories: ["Calzado"] }), {});
assert.deepEqual(changedProductFields(previous, { ...previous, categories: [] }), { categories: [] });

console.log("CATALOG_SYNC_OK retries, persistent outage, permission/auth errors, lost response and minimal product updates");
