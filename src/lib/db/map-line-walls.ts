import { getDatabase, parseJson } from "@/lib/db/core";
import { normalizeLineWalls, type LineWall } from "@/lib/battlemap/line-walls";

// The line_walls_json column on prepared_maps and battle_maps: the walls of an
// imported map kept as lines (src/lib/battlemap/line-walls.ts). Kept beside the
// two map modules, like the addon view's column (map-addon-view.ts).

type MapTable = "prepared_maps" | "battle_maps";

export function readMapLineWalls(row: { line_walls_json?: string | null; width: number; height: number }): LineWall[] {
  return normalizeLineWalls(parseJson<unknown>(row.line_walls_json ?? "[]", []), row.width, row.height);
}

export function writeMapLineWalls(table: MapTable, mapId: string, lines: readonly LineWall[]): void {
  getDatabase().prepare(`UPDATE ${table} SET line_walls_json = ? WHERE id = ?`).run(JSON.stringify(lines), mapId);
}
