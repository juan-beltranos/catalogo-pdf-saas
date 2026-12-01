import assert from "node:assert/strict";
import { catalogShareMetadata, isCatalogId, publicCatalogPath } from "../helper/publicCatalog";

const id = "1fa79648-99ea-4d67-a355-cc58765a885b";
assert.ok(isCatalogId(id));
assert.equal(isCatalogId("mi-tienda"), false);
assert.equal(publicCatalogPath("mi-tienda", "audience"), "/catalogo/mi-tienda?publico=audience");
assert.equal(publicCatalogPath(id), `/catalogo/${id}`);
const metadata = catalogShareMetadata({ name: "Mi tienda", catalogName: "Principal", logo: "https://assets.example/logo.jpg", path: publicCatalogPath("mi-tienda", "audience"), origin: "https://catalogos.example" });
assert.equal(metadata.title, "Mi tienda");
assert.equal(metadata.openGraph?.title, "Mi tienda");
assert.equal(metadata.openGraph?.url, "https://catalogos.example/catalogo/mi-tienda?publico=audience");
assert.deepEqual(metadata.openGraph?.images, [{ url: "https://assets.example/logo.jpg", alt: "Logo de Mi tienda" }]);
assert.deepEqual(catalogShareMetadata({ name: "", catalogName: "Catálogo", logo: "data:image/jpeg;base64,abc", path: "/catalogo/tienda", origin: "https://catalogos.example" }).openGraph?.images, []);
console.log("Public catalogs: friendly paths, legacy IDs, audience parameter and company sharing metadata passed.");
