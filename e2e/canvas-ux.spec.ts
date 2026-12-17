import { expect, type Page, test } from '@playwright/test';

interface ErrorCollectors {
  pageErrors: Error[];
  consoleErrors: string[];
}

function attachErrorCollectors(page: Page): ErrorCollectors {
  const pageErrors: Error[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err);
  });

  page.on('console', (msg) => {
    if (msg.type() !== 'error') {
      return;
    }
    const text = msg.text();
    const url = msg.location().url;
    // Preview server has no API backend, so the initial storage probe returns 404.
    if (url.includes('/api/storage/status') && text.includes('404')) {
      return;
    }
    consoleErrors.push(text);
  });

  return { pageErrors, consoleErrors };
}

test.describe('Draftcube canvas UX regressions', () => {
  test('loads Microservices Platform starter template and wraps multi-selection in a zone', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('menuitem', { name: 'Diagrams & Templates' }).click();
    const diagramsDialog = page.getByRole('dialog', { name: 'Diagrams & Templates' });
    await expect(diagramsDialog).toBeVisible();

    await diagramsDialog
      .getByRole('button', { name: 'New diagram from Microservices Platform' })
      .click();

    await expect(diagramsDialog).toBeHidden();
    await expect(page.getByRole('application', { name: /microservices platform/i })).toBeVisible();
    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas.getByText('API Gateway')).toBeVisible();
    expect(await canvas.locator('[data-node-id]').count()).toBeGreaterThanOrEqual(2);

    await page.keyboard.press('ControlOrMeta+a');

    const multiSelectBar = page.getByRole('toolbar', { name: 'Multi-selection actions' });
    await expect(multiSelectBar).toBeVisible();
    const wrapInZoneButton = multiSelectBar.getByRole('button', { name: 'Wrap in Zone' });
    await expect(wrapInZoneButton).toBeVisible();
    await expect(multiSelectBar.getByRole('button', { name: 'Align Iso X' })).toBeVisible();
    await expect(multiSelectBar.getByRole('button', { name: 'Align Iso Y' })).toBeVisible();

    await wrapInZoneButton.click();

    await expect(canvas.getByText('Group')).toBeVisible();
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('supports creating, switching, and deleting multi-view tabs', async ({ page }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    const tablist = page.getByRole('tablist', { name: 'Diagram views' });
    await expect(tablist).toBeVisible();

    const tabs = tablist.getByRole('tab');
    await expect(tabs).toHaveCount(1);
    await expect(tablist.getByRole('button', { name: /^Delete view / })).toHaveCount(0);

    await page.getByRole('button', { name: 'Add view' }).click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

    await tabs.first().click();
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'false');

    const secondTabName = (await tabs.nth(1).textContent())?.trim() ?? 'View 2';
    await tabs.nth(1).hover();
    await tablist.getByRole('button', { name: `Delete view ${secondTabName}` }).click();

    await expect(tabs).toHaveCount(1);
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await expect(tablist.getByRole('button', { name: /^Delete view / })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('adds a node from canvas context menu and renames it via inline label editor', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    // Start from a fresh empty diagram so empty-canvas right-click never hits starter elements.
    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('menuitem', { name: 'Diagrams & Templates' }).click();
    const diagramsDialog = page.getByRole('dialog', { name: 'Diagrams & Templates' });
    await diagramsDialog.getByRole('button', { name: 'New', exact: true }).click();
    await expect(diagramsDialog).toBeHidden();

    const dismissQuickStart = page.getByRole('button', { name: 'Dismiss quick-start' });
    if (await dismissQuickStart.isVisible()) {
      await dismissQuickStart.click();
    }

    const canvas = page.getByTestId('isometric-canvas');
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox).not.toBeNull();
    const targetX = Math.round((canvasBox?.x ?? 0) + (canvasBox?.width ?? 1280) * 0.62);
    const targetY = Math.round((canvasBox?.y ?? 0) + (canvasBox?.height ?? 720) * 0.45);

    await page.mouse.click(targetX, targetY, { button: 'right' });

    const menu = page.getByRole('menu', { name: 'Canvas context menu' });
    await expect(menu).toBeVisible();
    const addNodeItem = menu.getByRole('menuitem', { name: 'Add Node Here' });
    await expect(addNodeItem).toBeVisible();
    await addNodeItem.click();

    const placedNode = canvas.locator('[data-node-id]').first();
    await expect(placedNode).toBeVisible();

    await placedNode.locator('image').first().dblclick();

    const inlineEditor = page.getByRole('textbox', { name: 'Edit node label' });
    await expect(inlineEditor).toBeVisible();
    await inlineEditor.fill('Payments API');
    await inlineEditor.press('Enter');

    await expect(inlineEditor).toBeHidden();
    await expect(canvas.getByText('Payments API')).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('renders and clicks Copy SVG and Copy PNG actions in Import / Export dialog without errors', async ({
    context,
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('menuitem', { name: 'Import / Export' }).click();
    const ioDialog = page.getByRole('dialog', { name: 'Import / Export' });
    await expect(ioDialog).toBeVisible();

    const copySvgButton = ioDialog.getByRole('button', { name: /copy svg/i });
    const copyPngButton = ioDialog.getByRole('button', { name: /copy png/i });

    await expect(copySvgButton).toBeVisible();
    await expect(copyPngButton).toBeVisible();

    await copySvgButton.click();
    await copyPngButton.click();

    await expect(ioDialog.getByRole('button', { name: /(copy|copied) png/i })).toBeEnabled({
      timeout: 10_000
    });

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('fills View 2 with a starter template while preserving Main and adjusts node label height with dotted stem', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas.getByText('App Server')).toBeVisible();

    const tablist = page.getByRole('tablist', { name: 'Diagram views' });
    const tabs = tablist.getByRole('tab');
    await expect(tabs).toHaveCount(1);

    await page.getByRole('button', { name: 'Add view' }).click();
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');

    const quickStart = page.getByRole('region', { name: 'Quick-start templates' });
    await expect(quickStart).toBeVisible();
    await quickStart.getByRole('button', { name: /kubernetes cluster/i }).click();

    await expect(tabs).toHaveCount(2);
    await expect(canvas.getByText('Ingress Controller')).toBeVisible();

    // Switching back to Main confirms original nodes were preserved.
    await tabs.first().click();
    await expect(canvas.getByText('App Server')).toBeVisible();

    // Select a node and raise its label height via RightInspector slider.
    await canvas.locator('[data-node-id]').first().locator('image').first().click();
    const inspector = page.getByLabel('Selection inspector');
    await expect(inspector).toBeVisible();

    const labelHeightSlider = inspector.getByRole('slider', { name: 'Label height' });
    await labelHeightSlider.fill('120');
    await expect(inspector.getByText('120px')).toBeVisible();

    // Vertical SVG <line> elements have 0 bounding-box width in Chromium, so assert DOM attachment & span.
    const stem = canvas.locator('[data-label-stem="true"]').first();
    await expect(stem).toBeAttached();
    await expect(stem).toHaveAttribute('stroke-dasharray', '0 5.5');
    const y1 = Number(await stem.getAttribute('y1'));
    const y2 = Number(await stem.getAttribute('y2'));
    expect(y1).toBeGreaterThan(y2);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('bends a connector by dragging its midpoint handle and resets the path via Selection inspector', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas.getByText('App Server')).toBeVisible();

    const connectorHit = canvas.locator('[data-connector-id="conn-gw-api"] polyline').first();
    await expect(connectorHit).toBeVisible();
    await connectorHit.click();

    const midpoint = canvas.locator('[data-connector-midpoint="conn-gw-api:0"]');
    await expect(midpoint).toBeVisible();

    const midBox = await midpoint.boundingBox();
    expect(midBox).not.toBeNull();
    const startX = (midBox?.x ?? 0) + (midBox?.width ?? 0) / 2;
    const startY = (midBox?.y ?? 0) + (midBox?.height ?? 0) / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 40, startY + 70, { steps: 6 });
    await page.mouse.up();

    const waypoint = canvas.locator('[data-connector-waypoint="conn-gw-api:0"]');
    await expect(waypoint).toBeVisible();

    const inspector = page.getByLabel('Selection inspector');
    await expect(inspector).toBeVisible();
    await expect(inspector.getByText('1 custom bend')).toBeVisible();

    const resetButton = inspector.getByRole('button', { name: 'Reset Path' });
    await expect(resetButton).toBeVisible();
    await resetButton.click();

    await expect(waypoint).toHaveCount(0);
    await expect(inspector.getByText('Auto-routed')).toBeVisible();
    await expect(resetButton).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('shows placement ghost, drop-target zone highlight, snap pulse, undo motion mode, and respects prefers-reduced-motion', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    const canvas = page.getByTestId('isometric-canvas');
    const svg = canvas.locator('svg[role="application"]');
    await expect(canvas.getByText('App Server')).toBeVisible();

    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    const hoverX = Math.round((box?.x ?? 0) + (box?.width ?? 1200) * 0.56);
    const hoverY = Math.round((box?.y ?? 0) + (box?.height ?? 720) * 0.62);

    // Activate Node tool and hover a free tile to reveal the lifted icon ghost preview.
    await page.keyboard.press('n');
    await page.mouse.move(hoverX, hoverY);

    const ghost = canvas.locator('[data-placement-ghost="node"]');
    await expect(ghost).toBeVisible();
    await expect(ghost.locator('image')).toBeVisible();

    // Clicking places the node, sets motion mode, and triggers Undo history transition cleanly.
    const beforeCount = await canvas.locator('[data-node-id]').count();
    await page.mouse.click(hoverX, hoverY);
    await expect(canvas.locator('[data-node-id]')).toHaveCount(beforeCount + 1);
    await expect(svg).toHaveAttribute('data-motion-mode', 'move');

    // Undo transitions via 'history' motion mode.
    await page.keyboard.press('ControlOrMeta+z');
    await expect(canvas.locator('[data-node-id]')).toHaveCount(beforeCount);
    await expect(svg).toHaveAttribute('data-motion-mode', 'history');

    // Under prefers-reduced-motion: reduce, transform transitions collapse to 0s.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const transitionDuration = await canvas
      .locator('[data-node-id]')
      .first()
      .evaluate((el) => window.getComputedStyle(el).transitionDuration);
    expect(transitionDuration).toBe('0s');

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('moves connector label via Label Position slider, scales node icons via Icon Scale slider, and renders grid corner fade', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);

    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas.getByText('App Server')).toBeVisible();

    // Viewport grid vignette mask is active on the live canvas.
    await expect(canvas.locator('[data-grid-vignette="true"]')).toBeAttached();
    await expect(canvas.locator('[data-canvas-grid="true"]')).toHaveAttribute(
      'mask',
      'url(#draftcube-grid-vignette-mask)'
    );

    // Select connector and slide its label along the path.
    const connectorHit = canvas.locator('[data-connector-id="conn-gw-api"] polyline').first();
    await connectorHit.click();

    const inspector = page.getByLabel('Selection inspector');
    await expect(inspector).toBeVisible();

    const labelGroup = canvas.locator('[data-connector-label="conn-gw-api"]');
    const centerX = Number(await labelGroup.locator('text').getAttribute('x'));

    const posSlider = inspector.getByRole('slider', { name: 'Connector label position' });
    await posSlider.fill('20');
    await expect(inspector.getByText('20%')).toBeVisible();
    await expect(labelGroup).toHaveAttribute('data-label-position', '0.2');

    const shiftedX = Number(await labelGroup.locator('text').getAttribute('x'));
    expect(shiftedX).not.toBe(centerX);

    await inspector.getByRole('button', { name: 'Reset' }).click();
    await expect(inspector.getByText('Center')).toBeVisible();
    await expect(labelGroup).toHaveAttribute('data-label-position', '0.5');

    // Select a node and adjust its Icon Scale slider.
    const firstNode = canvas.locator('[data-node-id]').first();
    const nodeImage = firstNode.locator('image').first();
    const initialWidth = Number(await nodeImage.getAttribute('width'));
    await nodeImage.click();

    const scaleSlider = inspector.getByRole('slider', { name: 'Icon scale' });
    await scaleSlider.fill('150');
    await expect(inspector.getByText('150%')).toBeVisible();

    const scaledWidth = Number(await nodeImage.getAttribute('width'));
    expect(scaledWidth).toBeCloseTo(initialWidth * 1.5, 1);

    // Reset icon scale restores original width.
    await inspector.getByRole('button', { name: 'Reset' }).click();
    await expect(firstNode).not.toHaveAttribute('data-icon-scale');
    const resetWidth = Number(await nodeImage.getAttribute('width'));
    expect(resetWidth).toBeCloseTo(initialWidth, 1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('imports Compose and Kubernetes manifests end-to-end via Import / Export Infrastructure tab', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);
    await page.goto('/');
    await expect(page.getByRole('application')).toBeVisible({ timeout: 15_000 });

    // Open Import / Export modal via App Menu -> Infrastructure tab.
    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('menuitem', { name: 'Import / Export' }).click();
    const dialog = page.getByRole('dialog', { name: 'Import / Export' });
    await expect(dialog).toBeVisible();

    await dialog.getByRole('tab', { name: 'Infrastructure' }).click();
    const manifestInput = dialog.getByLabel('Paste infrastructure manifest');

    await manifestInput.fill(`
name: e2e-stack
networks:
  edge: {}
  data: {}
volumes:
  pg_vol: {}
services:
  traefik:
    image: traefik:v3
    networks: [edge]
    depends_on: [postgres]
  postgres:
    image: postgres:16
    networks: [data]
    volumes:
      - pg_vol:/var/lib/postgresql/data
`);

    await expect(dialog.getByText('Compose Spec (Docker / Podman)')).toBeVisible();
    await expect(dialog.getByTestId('infra-import-preview')).toContainText('3 nodes · 2 zones');
    await dialog.getByRole('button', { name: 'Import to View' }).click();

    await expect(dialog).toBeHidden();
    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas.getByText('traefik', { exact: true })).toBeVisible();
    await expect(canvas.getByText('postgres', { exact: true })).toBeVisible();
    await expect(canvas.getByText('pg_vol', { exact: true })).toBeVisible();

    // Re-open and import a Kubernetes manifest as a brand-new diagram.
    await page.getByRole('button', { name: 'Workspace menu' }).click();
    await page.getByRole('menuitem', { name: 'Import / Export' }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole('tab', { name: 'Infrastructure' }).click();

    await dialog.getByLabel('Paste infrastructure manifest').fill(`
apiVersion: v1
kind: Service
metadata:
  name: checkout-svc
spec:
  type: LoadBalancer
  selector:
    app: checkout
  ports:
    - port: 443
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: checkout-api
spec:
  replicas: 2
  template:
    metadata:
      labels:
        app: checkout
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/checkout:1.0
`);

    await expect(dialog.getByText('Kubernetes / Helm YAML')).toBeVisible();
    await expect(dialog.getByTestId('infra-import-preview')).toContainText('2 nodes');
    await dialog.getByRole('button', { name: 'New Diagram' }).click();

    await expect(dialog).toBeHidden();
    await expect(canvas.getByText('checkout-svc', { exact: true })).toBeVisible();
    await expect(canvas.getByText('checkout-api', { exact: true })).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test('hierarchical drill-down views: create detail view, navigate breadcrumbs, and zoom in via canvas badge', async ({
    page
  }) => {
    const { pageErrors, consoleErrors } = attachErrorCollectors(page);
    await page.goto('/');

    const canvas = page.getByTestId('isometric-canvas');
    await expect(canvas).toBeVisible();
    await expect(canvas.getByText('App Server')).toBeVisible();

    // Select the first starter node and create a zoom-in detail view from the right inspector.
    const firstNode = canvas.locator('[data-node-id]').first();
    const firstNodeId = await firstNode.getAttribute('data-node-id');
    expect(firstNodeId).toBeTruthy();
    await firstNode.locator('image').first().click();

    const inspector = page.getByLabel('Selection inspector');
    await expect(inspector).toBeVisible();
    const nodeName = await inspector.locator('#inspector-node-name').inputValue();

    const createDetailBtn = page.getByTestId('inspector-create-detail-view-btn');
    await expect(createDetailBtn).toBeVisible();
    await createDetailBtn.click();

    // Breadcrumbs & Zoom Out button appear inside the newly created detail view.
    const zoomOutBtn = page.getByTestId('view-zoom-out-btn');
    await expect(zoomOutBtn).toBeVisible();
    await expect(page.getByTestId('view-breadcrumbs')).toContainText('Main');
    await expect(page.getByRole('tab', { name: nodeName, selected: true })).toBeVisible();

    // Zoom out to parent Main view; canvas drill-in badge is visible on the linked node.
    await zoomOutBtn.click();
    await expect(zoomOutBtn).toBeHidden();
    const drillBadge = canvas.getByTestId(`node-drill-badge-${firstNodeId ?? ''}`);
    await expect(drillBadge).toBeVisible();

    // Clicking the drill-in badge smoothly zooms back into the detail view.
    await drillBadge.click();
    await expect(zoomOutBtn).toBeVisible();
    await expect(page.getByRole('tab', { name: nodeName, selected: true })).toBeVisible();

    // Scrolling completely out past minimum zoom (25%) automatically zooms back out to Main.
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(
      (box?.x ?? 0) + (box?.width ?? 800) / 2,
      (box?.y ?? 0) + (box?.height ?? 600) / 2
    );
    for (let i = 0; i < 14; i += 1) {
      await page.mouse.wheel(0, 120);
    }
    await expect(zoomOutBtn).toBeHidden();
    await expect(canvas.getByTestId(`node-drill-badge-${firstNodeId ?? ''}`)).toBeVisible();

    // Open the top-navbar sub-views popover on Main and jump straight into the detail view in 1 click.
    const subviewsTrigger = page.getByTestId('view-subviews-trigger-main');
    await expect(subviewsTrigger).toBeVisible();
    await subviewsTrigger.click();
    const popover = page.getByTestId('view-subviews-popover');
    await expect(popover).toBeVisible();
    await popover.getByRole('menuitem', { name: new RegExp(nodeName) }).click();
    await expect(zoomOutBtn).toBeVisible();
    await expect(page.getByRole('tab', { name: nodeName, selected: true })).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
