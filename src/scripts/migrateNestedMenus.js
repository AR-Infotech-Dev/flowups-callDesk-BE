import { pathToFileURL } from "node:url";
import { query, DB_PREFIX, getDbPool } from "../config/database.js";

// Additive migration: existing menus stay at the root with their current IDs/order.
export async function migrateNestedMenus() {
  const table = `\`${DB_PREFIX}menu_master\``;
  const columns = new Set((await query(`SHOW COLUMNS FROM ${table}`)).map((row) => row.Field));
  const additions = [];
  if (!columns.has("is_parent")) additions.push("ADD COLUMN is_parent TINYINT(1) NOT NULL DEFAULT 0");
  if (!columns.has("parent_id")) additions.push("ADD COLUMN parent_id INT NULL DEFAULT NULL");
  const indexes = await query(`SHOW INDEX FROM ${table}`);
  if (!indexes.some((row) => row.Key_name === "idx_menu_parent_order")) {
    additions.push("ADD INDEX idx_menu_parent_order (parent_id, menu_index)");
  }
  if (additions.length) await query(`ALTER TABLE ${table} ${additions.join(", ")}`);
  return additions.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const changes = await migrateNestedMenus();
    console.log(changes ? "Nested menu migration completed." : "Nested menu schema is already up to date.");
  } catch (error) {
    console.error("Nested menu migration failed:", error.code || error.message);
    process.exitCode = 1;
  } finally {
    await getDbPool().end();
  }
}
