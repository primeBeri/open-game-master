import type { LineWall } from "@/lib/battlemap/line-walls";
import { LINE_WALL_EDGE, LINE_WALL_WIDTH, lineWallLook } from "@/app/campaigns/[campaignId]/lineWallDraw";

// The walls an imported map kept as lines, over the ground and under the
// figures. Only a view that carries them draws any (view-types.ts lineWalls).
//
// A player whose board has the map's own picture is shown the doors alone: the
// picture already shows them the walls, and which door stands open is news.
export function LineWallLayer({ lines: all, tile, doorsOnly = false }: { lines: readonly LineWall[]; tile: number; doorsOnly?: boolean }) {
  const lines = doorsOnly ? all.filter((line) => line.kind === "door") : all;
  const ends = (line: LineWall) => ({ x1: line.a.x * tile, y1: line.a.y * tile, x2: line.b.x * tile, y2: line.b.y * tile });
  return (
    <g data-layer="line-walls" pointerEvents="none" strokeLinecap="round">
      {/* Every edge first, so no line's edge crosses the line it meets. */}
      <g stroke={LINE_WALL_EDGE.colour} strokeWidth={LINE_WALL_EDGE.width * tile}>
        {lines.map((line, index) => (
          <line key={index} {...ends(line)} />
        ))}
      </g>
      {lines.map((line, index) => {
        const { colour, dash } = lineWallLook(line);
        return (
          <line
            key={index}
            data-kind={line.kind}
            data-door={line.kind === "door" ? (line.door ?? "closed") : undefined}
            {...ends(line)}
            stroke={colour}
            strokeWidth={LINE_WALL_WIDTH * tile}
            strokeDasharray={dash?.map((part) => part * tile).join(" ")}
          />
        );
      })}
    </g>
  );
}
