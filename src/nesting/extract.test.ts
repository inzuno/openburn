// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { Group, Path, Polygon, Rect } from 'fabric';
import { applySceneTransform, detachFromGroup, partFromObject, splitObject, type NestRole } from './extract';
import { evenOddArea, placementMatrix } from './geometry';
import type { Pt } from './types';

function bounds(polys: Pt[][]) {
  const xs = polys.flat().map((p) => p.x);
  const ys = polys.flat().map((p) => p.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

const OPTS = { keepTextUnmirrored: true };

describe('nesting/extract', () => {
  it('reads a rect in scene coordinates', () => {
    const rect = new Rect({ left: 10, top: 20, width: 30, height: 15, strokeWidth: 0 });
    const part = partFromObject(rect, 'r', OPTS)!;
    expect(part.rings).toHaveLength(1);
    const b = bounds(part.rings);
    expect(b.minX).toBeCloseTo(10, 6);
    expect(b.minY).toBeCloseTo(20, 6);
    expect(b.maxX).toBeCloseTo(40, 6);
    expect(b.maxY).toBeCloseTo(35, 6);
  });

  it('keeps holes on the cut layer and fills engravings on other layers', () => {
    const outer = new Path('M 0 0 L 40 0 L 40 40 L 0 40 Z', { strokeWidth: 0 });
    const hole = new Path('M 10 10 L 30 10 L 30 30 L 10 30 Z', { strokeWidth: 0 });
    const engraving = new Polygon(
      [
        { x: 2, y: 2 },
        { x: 6, y: 2 },
        { x: 6, y: 6 },
      ],
      { strokeWidth: 0 },
    );
    (outer as unknown as { layerId: string }).layerId = 'cut';
    (hole as unknown as { layerId: string }).layerId = 'cut';
    (engraving as unknown as { layerId: string }).layerId = 'engrave';
    const group = new Group([outer, hole, engraving]);
    const part = partFromObject(group, 'g', OPTS)!;
    expect(part.rings).toHaveLength(2);
    expect(part.solids).toHaveLength(1);
    expect(evenOddArea(part.rings)).toBeCloseTo(1600 - 400, 3);
    expect(part.canMirror).toBe(true);
  });

  it('flattens curves and follows the group transform', () => {
    const curve = new Path('M 0 0 C 10 -10 20 10 30 0 L 30 20 L 0 20 Z', { strokeWidth: 0 });
    const group = new Group([curve], { left: 100, top: 50, angle: 90, strokeWidth: 0 });
    const part = partFromObject(group, 'c', OPTS)!;
    expect(part.rings[0].length).toBeGreaterThan(8);
    const b = bounds(part.rings);
    const br = group.getBoundingRect();
    expect(b.maxX - b.minX).toBeCloseTo(br.width, 0);
    expect(b.maxY - b.minY).toBeCloseTo(br.height, 0);
  });

  it('moves an object exactly like the placement transforms its geometry', () => {
    const rect = new Rect({ left: 5, top: 5, width: 20, height: 10, strokeWidth: 0 });
    const before = partFromObject(rect, 'r', OPTS)!;
    const m = placementMatrix({ angle: 30, mirrored: true, x: 50, y: 40 });
    const expected = before.rings[0].map((p) => ({
      x: m[0] * p.x + m[2] * p.y + m[4],
      y: m[1] * p.x + m[3] * p.y + m[5],
    }));
    applySceneTransform(rect, m);
    const after = partFromObject(rect, 'r', OPTS)!;
    const eb = bounds([expected]);
    const ab = bounds(after.rings);
    expect(ab.minX).toBeCloseTo(eb.minX, 6);
    expect(ab.minY).toBeCloseTo(eb.minY, 6);
    expect(ab.maxX).toBeCloseTo(eb.maxX, 6);
    expect(ab.maxY).toBeCloseTo(eb.maxY, 6);
  });

  it('splits a group by the nesting role of each layer', () => {
    const cut = new Path('M 0 0 L 40 0 L 40 40 L 0 40 Z', { strokeWidth: 0 });
    const obstacle = new Rect({ left: 50, top: 0, width: 10, height: 10, strokeWidth: 0 });
    const outline = new Rect({ left: -20, top: -20, width: 200, height: 200, strokeWidth: 0 });
    const hiddenOutline = new Rect({ left: -30, top: -30, width: 10, height: 10, strokeWidth: 0 });
    const layers: Record<string, { role: NestRole; visible: boolean }> = {
      cut: { role: 'part', visible: true },
      obs: { role: 'obstacle', visible: true },
      sheet: { role: 'sheet', visible: true },
      hiddenSheet: { role: 'sheet', visible: false },
    };
    (cut as unknown as { layerId: string }).layerId = 'cut';
    (obstacle as unknown as { layerId: string }).layerId = 'obs';
    (outline as unknown as { layerId: string }).layerId = 'sheet';
    (hiddenOutline as unknown as { layerId: string }).layerId = 'hiddenSheet';
    const group = new Group([cut, obstacle, outline, hiddenOutline]);
    const split = splitObject(group, 'g', OPTS, (id) => layers[id ?? 'cut']);

    expect(split.part!.rings).toHaveLength(1);
    expect(bounds(split.part!.rings).maxX).toBeCloseTo(40, 6);
    expect(split.obstacle!.rings).toHaveLength(1);
    expect(bounds(split.obstacle!.rings).minX).toBeCloseTo(50, 6);
    expect(split.sheet).toHaveLength(1);
    expect(split.hiddenLayers).toEqual(['hiddenSheet']);
    // Every fixed shape leaves the group before it moves, hidden ones included.
    expect(split.fixedLeaves).toEqual([obstacle, outline, hiddenOutline]);
  });

  it('keeps a lone fixed object in place without detaching anything', () => {
    const rect = new Rect({ left: 0, top: 0, width: 10, height: 10, strokeWidth: 0 });
    const split = splitObject(rect, 'r', OPTS, () => ({ role: 'obstacle', visible: true }));
    expect(split.part).toBeNull();
    expect(split.obstacle).not.toBeNull();
    expect(split.fixedLeaves).toEqual([]);
  });

  it('detaches a shape from a transformed group without moving anything', () => {
    const a = new Rect({ left: 0, top: 0, width: 10, height: 10, strokeWidth: 0 });
    const b = new Rect({ left: 30, top: 5, width: 8, height: 4, strokeWidth: 0 });
    const group = new Group([a, b], { left: 100, top: 40, angle: 30, scaleX: 2, scaleY: 2 });
    const before = { a: partFromObject(a, 'a', OPTS)!, b: partFromObject(b, 'b', OPTS)! };
    const canvas = { add: vi.fn() };
    detachFromGroup(b, canvas);
    expect(canvas.add).toHaveBeenCalledWith(b);
    expect(group.getObjects()).toEqual([a]);
    for (const [obj, part] of [
      [a, before.a],
      [b, before.b],
    ] as const) {
      const now = bounds(partFromObject(obj, 'x', OPTS)!.rings);
      const was = bounds(part.rings);
      expect(now.minX).toBeCloseTo(was.minX, 6);
      expect(now.minY).toBeCloseTo(was.minY, 6);
      expect(now.maxX).toBeCloseTo(was.maxX, 6);
      expect(now.maxY).toBeCloseTo(was.maxY, 6);
    }
  });
});
