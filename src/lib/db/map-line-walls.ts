import { getDatabase, parseJson } from "@/lib/db/core";
import { normalizeLineWalls, type LineWall } from "@/lib/battlemap/line-walls";

// The line_walls_json column on prepared_maps and battle_maps: the walls of an
// imported map kept as lines (src/lib/battlemap/line-walls.ts). Kept beside the
// two map modules, like the addon view's column (map-addon-view.ts).

type MapTable = "prepared_maps" | "battle_maps";

// The lines last read, by the stored text: a board's row is read many times a
// turn, and the same lines must come back as the same list for the index kept
// with them (line-walls.ts lineWallsOf) to be found again. Nobody writes to a
// list handed out.
const CAPACITY = 16;
const read = new Map<string, LineWall[]>();

export function readMapLineWalls(row: { line_walls_json?: string | null; width: number; height: number }): LineWall[] {
  const text = row.line_walls_json ?? "[]";
  if (text === "[]") {
    return [];
  }
  const key = `${row.width}x${row.height}|${text}`;
  const lines = read.get(key) ?? normalizeLineWalls(parseJson<unknown>(text, []), row.width, row.height);
  read.delete(key);
  read.set(key, lines);
  if (read.size > CAPACITY) {
    read.delete(read.keys().next().value!);
  }
  return lines;
}

export function writeMapLineWalls(table: MapTable, mapId: string, lines: readonly LineWall[]): void {
  getDatabase().prepare(`UPDATE ${table} SET line_walls_json = ? WHERE id = ?`).run(JSON.stringify(lines), mapId);
}
