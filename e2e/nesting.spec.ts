import path from 'node:path';
import {
  test,
  expect,
  _electron as electron,
  type ElectronApplication,
  type Page,
} from '@playwright/test';
import { createTestProfile, dismissWelcome, launchEnv, removeTestProfile } from './helpers';

const repoRoot = path.resolve(__dirname, '..');

let app: ElectronApplication;
let page: Page;
const profile = createTestProfile();
const workers: string[] = [];

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Ws = {
  snapshotDocument: () => {
    canvas: { objects: unknown[] };
    layers: { id: string; name: string; color: string; settings: Record<string, unknown> }[];
  };
  applyRecoveredDocument: (doc: unknown, path: string | null) => Promise<boolean>;
  selectAll: () => void;
  undo: () => void;
  canvas: {
    getObjects: () => { width: number; height: number; calcTransformMatrix: () => number[] }[];
    discardActiveObject: () => void;
  };
};

/**
 * Geometric boxes of every rectangle, in scene mm (getBoundingRect would add
 * the on-screen stroke width).
 */
function boxes(): Promise<Box[]> {
  return page.evaluate(() => {
    const ws = (window as unknown as { __openburn: Ws }).__openburn;
    ws.canvas.discardActiveObject();
    return ws.canvas.getObjects().map((o) => {
      const m = o.calcTransformMatrix();
      const w = o.width / 2;
      const h = o.height / 2;
      const pts = [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
      ].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const left = Math.min(...xs);
      const top = Math.min(...ys);
      return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
    });
  });
}

test.beforeAll(async () => {
  app = await electron.launch({ args: [repoRoot, '--no-sandbox'], env: launchEnv(profile) });
  page = await app.firstWindow();
  page.on('worker', (w) => workers.push(w.url()));
  await page.waitForLoadState('domcontentloaded');
  await dismissWelcome(page);
  await page.waitForFunction(() => !!(window as unknown as { __openburn?: unknown }).__openburn);
});

test.afterAll(async () => {
  await app?.close();
  removeTestProfile(profile);
});

test('Arrange → Nesting packs the parts on the sheet in workers and undoes in one step', async () => {
  // Six rectangles scattered over the bed, and a short search.
  await page.evaluate(async () => {
    localStorage.setItem(
      'openburn.nesting',
      JSON.stringify({ sheetWidth: 100, sheetHeight: 100, spacing: 2, margin: 1, timeLimit: 2, leftover: 'side', side: 'right', freeRotation: false, rotationStep: 90 }),
    );
    const ws = (window as unknown as { __openburn: Ws }).__openburn;
    const doc = ws.snapshotDocument();
    const layerId = doc.layers[0].id;
    doc.canvas.objects = Array.from({ length: 6 }, (_, i) => ({
      type: 'Rect',
      version: '6.5.1',
      left: 150 + i * 60,
      top: 200 + (i % 3) * 70,
      width: 20 + i * 4,
      height: 15 + (i % 2) * 10,
      fill: null,
      stroke: '#ff0000',
      strokeWidth: 0,
      layerId,
    }));
    await ws.applyRecoveredDocument(doc, null);
  });
  const before = await boxes();
  expect(before).toHaveLength(6);
  await page.evaluate(() => (window as unknown as { __openburn: Ws }).__openburn.selectAll());

  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Nesting…' }).click();
  const dialog = page.locator('.dialog');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Restart' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator('.nest-summary')).toContainText('6/6 parts');
  expect(workers.some((u) => /nest\.worker/.test(u))).toBe(true);

  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.dialog')).toHaveCount(0);

  const after = await boxes();
  for (const b of after) {
    expect(b.left).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(b.top).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(b.left + b.width).toBeLessThanOrEqual(99 + 1e-6);
    expect(b.top + b.height).toBeLessThanOrEqual(99 + 1e-6);
  }
  // Quarter turns only, so the boxes are the parts: they keep the 2 mm spacing.
  for (let i = 0; i < after.length; i += 1) {
    for (let j = i + 1; j < after.length; j += 1) {
      const a = after[i];
      const b = after[j];
      const overlapX = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      const overlapY = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
      expect(Math.min(-overlapX, -overlapY) >= 2 - 1e-6 || -overlapX >= 2 - 1e-6 || -overlapY >= 2 - 1e-6).toBe(true);
    }
  }

  await page.evaluate(() => (window as unknown as { __openburn: Ws }).__openburn.undo());
  await expect.poll(async () => (await boxes()).map((b) => Math.round(b.left))).toEqual(
    before.map((b) => Math.round(b.left)),
  );
});

test('shapes on a no-nesting layer stay put and parts keep clear of them', async () => {
  await page.evaluate(async () => {
    localStorage.setItem(
      'openburn.nesting',
      JSON.stringify({ sheetWidth: 100, sheetHeight: 100, spacing: 2, margin: 1, timeLimit: 2, leftover: 'side', side: 'right', freeRotation: false, rotationStep: 90, selectionOnly: false }),
    );
    const ws = (window as unknown as { __openburn: Ws }).__openburn;
    const doc = ws.snapshotDocument();
    const base = doc.layers[0];
    doc.layers = [
      base,
      { ...base, id: 'obstacles', name: 'Used', color: '#00aa00', settings: { ...base.settings, nestRole: 'obstacle' } },
    ];
    const rect = (left: number, top: number, width: number, height: number, layerId: string) => ({
      type: 'Rect',
      version: '6.5.1',
      left,
      top,
      width,
      height,
      fill: null,
      stroke: '#ff0000',
      strokeWidth: 0,
      layerId,
    });
    doc.canvas.objects = [
      // Already used: the left 40 mm of the board.
      rect(0, 0, 40, 100, 'obstacles'),
      rect(200, 200, 20, 20, base.id),
      rect(260, 200, 25, 15, base.id),
      // A group whose obstacle shape must stay where it is.
      {
        type: 'Group',
        version: '6.5.1',
        left: 300,
        top: 300,
        width: 60,
        height: 20,
        layerId: base.id,
        objects: [rect(-30, -10, 20, 20, base.id), rect(10, -10, 20, 20, 'obstacles')],
      },
    ];
    await ws.applyRecoveredDocument(doc, null);
  });
  const before = await boxes();
  expect(before).toHaveLength(4);

  await page.getByRole('button', { name: 'Arrange', exact: true }).click();
  await page.getByRole('button', { name: 'Nesting…' }).click();
  const dialog = page.locator('.dialog');
  await dialog.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Restart' })).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator('.nest-summary')).toContainText('3/3 parts');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(page.locator('.dialog')).toHaveCount(0);

  // The group's obstacle shape left the group: 5 top-level objects now.
  // The group's obstacle shape left the group without moving: 5 objects now.
  const after = await boxes();
  expect(after).toHaveLength(5);
  const same = (a: Box, b: Box) =>
    Math.abs(a.left - b.left) < 1e-6 &&
    Math.abs(a.top - b.top) < 1e-6 &&
    Math.abs(a.width - b.width) < 1e-6 &&
    Math.abs(a.height - b.height) < 1e-6;
  const strip = before[0];
  // Child at (10, -10) from the group's centre (330, 310), shifted like the
  // other shapes by half the display stroke.
  const stroke = strip.left;
  const groupObstacle = { left: 340 + stroke, top: 300 + stroke, width: 20, height: 20 };
  const fixed = after.filter((b) => same(b, strip) || same(b, groupObstacle));
  expect(fixed).toHaveLength(2);
  const moved = after.filter((b) => !fixed.includes(b));
  for (const b of moved) {
    // Clear of the used strip by the 2 mm spacing, and on the sheet.
    expect(b.left).toBeGreaterThanOrEqual(strip.left + strip.width + 2 - 1e-6);
    expect(b.left + b.width).toBeLessThanOrEqual(99 + 1e-6);
    expect(b.top).toBeGreaterThanOrEqual(1 - 1e-6);
    expect(b.top + b.height).toBeLessThanOrEqual(99 + 1e-6);
  }
});
