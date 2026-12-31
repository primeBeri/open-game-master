import type { LineWall } from "@/lib/battlemap/line-walls";

// How a line wall is drawn, on the board (BoardLineWalls.tsx) and in the
// map editor (terrainDraw.ts's canvas): a coloured line on a dark edge, so it
// reads over light art and dark. Widths are shares of a square.
export const LINE_WALL_EDGE = { colour: "#0c0a09", width: 0.2 } as const;
export const LINE_WALL_WIDTH = 0.1;
const LINE_WALL_COLOUR = {
  // Not a colour maps are drawn in, so the walls the rules use stand apart from
  // the ones in the picture.
  wall: "#d946ef",
  door: "#f59e0b",
  window: "#38bdf8",
  locked: "#ef4444",
  secret: "#a3e635",
} as const;

// An open door is drawn in dashes: a door, and a way through. A closed one is
// whole, and the GM sees a locked or a secret one in a colour of its own.
export function lineWallLook(line: LineWall): { colour: string; dash: [number, number] | null } {
  const door = line.kind === "door" ? line.door : undefined;
  return {
    colour: door === "locked" || door === "secret" ? LINE_WALL_COLOUR[door] : LINE_WALL_COLOUR[line.kind],
    dash: door === "open" ? [0.12, 0.22] : null,
  };
}

export function drawLineWalls(context: CanvasRenderingContext2D, lines: readonly LineWall[], tile: number) {
  const stroke = (line: LineWall, colour: string, width: number) => {
    context.strokeStyle = colour;
    context.lineWidth = Math.max(1, width * tile);
    context.beginPath();
    context.moveTo(line.a.x * tile, line.a.y * tile);
    context.lineTo(line.b.x * tile, line.b.y * tile);
    context.stroke();
  };
  context.save();
  context.lineCap = "round";
  // Every edge first, so no line's edge crosses the line it meets.
  lines.forEach((line) => stroke(line, LINE_WALL_EDGE.colour, LINE_WALL_EDGE.width));
  for (const line of lines) {
    const { colour, dash } = lineWallLook(line);
    context.setLineDash((dash ?? []).map((part) => part * tile));
    stroke(line, colour, LINE_WALL_WIDTH);
  }
  context.restore();
}
