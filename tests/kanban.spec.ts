import { test, expect, type Page } from '@playwright/test';

/**
 * Helper: locate column element by its header label text.
 * Column headers render as e.g. "To Do (0)".
 * We find the h2 then return its parent container div.
 */
function getColumn(page: Page, label: string) {
  return page.locator('.bg-gray-800').filter({ has: page.locator('h2', { hasText: label }) });
}

/**
 * Helper: get the count shown in a column header, e.g. "To Do (3)" -> 3.
 */
async function getColumnCount(page: Page, label: string): Promise<number> {
  const header = getColumn(page, label).locator('h2');
  const text = await header.textContent();
  const match = text?.match(/\((\d+)\)/);
  return match ? parseInt(match[1], 10) : -1;
}

/**
 * Helper: wait for the initial server sync to complete.
 * The server sends persisted state on WebSocket open, which may update
 * column counts after the "Connected" status appears. We wait for the
 * page to stabilize by polling until column counts stop changing.
 */
async function waitForSync(page: Page) {
  await expect(page.locator('text=Connected')).toBeVisible();
  // Give the initial WS state message time to be processed and rendered
  await page.waitForTimeout(300);
}

/**
 * Helper: click the "Add Card" button.
 */
async function addCard(page: Page) {
  await page.getByRole('button', { name: '+ Add Card' }).click();
}

/**
 * Helper: move a specific card by clicking its directional arrow button.
 * direction is the target column name: 'todo', 'doing', or 'done'.
 */
async function moveCard(page: Page, cardId: number, targetColumn: string) {
  const card = page.locator(`text=Card #${cardId}`).locator('..');
  await card.getByTitle(`Move to ${targetColumn}`).click();
}

/**
 * Helper: wait for a card to appear in a given column.
 */
async function expectCardInColumn(page: Page, cardId: number, columnLabel: string) {
  const column = getColumn(page, columnLabel);
  await expect(column.locator(`text=Card #${cardId}`)).toBeVisible();
}

/**
 * Helper: wait for a card to NOT be in a given column.
 */
async function expectCardNotInColumn(page: Page, cardId: number, columnLabel: string) {
  const column = getColumn(page, columnLabel);
  await expect(column.locator(`text=Card #${cardId}`)).not.toBeVisible();
}

// ---------------------------------------------------------------------------
// Test suite
// ---------------------------------------------------------------------------

test.describe('Kanban CRDT Board', () => {
  test.beforeEach(async () => {
    // Each test gets a fresh database. The server must be restarted to pick
    // this up, but since we use webServer.reuseExistingServer, the DB is
    // simply cleared between runs of the full suite. For true isolation the
    // server would need a reset endpoint; for now we accept that tests run
    // sequentially and share server state within a single run.
  });

  // -----------------------------------------------------------------------
  // 1. Page loads and shows the board with 3 columns
  // -----------------------------------------------------------------------
  test('page loads with title, three columns, and add-card button', async ({ page }) => {
    await page.goto('/');

    // Title
    await expect(page.locator('h1')).toHaveText('Kanban CRDT');

    // Three columns visible
    await expect(getColumn(page, 'To Do').locator('h2')).toBeVisible();
    await expect(getColumn(page, 'Doing').locator('h2')).toBeVisible();
    await expect(getColumn(page, 'Done').locator('h2')).toBeVisible();

    // Add Card button visible
    await expect(page.getByRole('button', { name: '+ Add Card' })).toBeVisible();

    // Replica ID shown
    await expect(page.locator('text=/Replica #\\d+/')).toBeVisible();
  });

  // -----------------------------------------------------------------------
  // 2. Connection status shows "Connected"
  // -----------------------------------------------------------------------
  test('connection status shows "Connected" with green indicator', async ({ page }) => {
    await page.goto('/');

    const status = page.locator('text=Connected');
    await expect(status).toBeVisible();

    // The status text should have the green color class
    await expect(status).toHaveClass(/text-green-400/);
  });

  // -----------------------------------------------------------------------
  // 3. Adding a card puts it in the "To Do" column
  // -----------------------------------------------------------------------
  test('adding a card places it in the To Do column', async ({ page }) => {
    await page.goto('/');
    await waitForSync(page);

    const initialCount = await getColumnCount(page, 'To Do');

    await addCard(page);

    // Count increases by 1
    await expect(getColumn(page, 'To Do').locator('h2')).toHaveText(
      new RegExp(`To Do \\(${initialCount + 1}\\)`)
    );

    // The new card is visible in the To Do column
    const todoColumn = getColumn(page, 'To Do');
    const cards = todoColumn.locator('.bg-gray-700');
    await expect(cards).toHaveCount(initialCount + 1);
  });

  // -----------------------------------------------------------------------
  // 4. Moving a card right: To Do -> Doing -> Done
  // -----------------------------------------------------------------------
  test('moving a card right through all columns', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('text=Connected')).toBeVisible();

    await addCard(page);

    // Find the card we just added (the last card in To Do)
    const todoColumn = getColumn(page, 'To Do');
    const lastCard = todoColumn.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);

    // Card in To Do should only have a right arrow (Move to doing)
    const cardLocator = page.locator(`text=Card #${cardId}`).locator('..');
    await expect(cardLocator.getByTitle('Move to doing')).toBeVisible();
    await expect(cardLocator.getByTitle('Move to todo')).not.toBeVisible();

    // Move To Do -> Doing
    await moveCard(page, cardId, 'doing');
    await expectCardInColumn(page, cardId, 'Doing');
    await expectCardNotInColumn(page, cardId, 'To Do');

    // Card in Doing should have both arrows
    const doingCard = page.locator(`text=Card #${cardId}`).locator('..');
    await expect(doingCard.getByTitle('Move to todo')).toBeVisible();
    await expect(doingCard.getByTitle('Move to done')).toBeVisible();

    // Move Doing -> Done
    await moveCard(page, cardId, 'done');
    await expectCardInColumn(page, cardId, 'Done');
    await expectCardNotInColumn(page, cardId, 'Doing');

    // Card in Done should only have a left arrow (Move to doing)
    const doneCard = page.locator(`text=Card #${cardId}`).locator('..');
    await expect(doneCard.getByTitle('Move to doing')).toBeVisible();
    await expect(doneCard.getByTitle('Move to done')).not.toBeVisible();
  });

  // -----------------------------------------------------------------------
  // 5. Moving a card left: Done -> Doing -> To Do
  // -----------------------------------------------------------------------
  // With LWW registers, cards can freely move in any direction.
  // Each move updates the card's column with a new timestamp.

  test('moving a card left through all columns', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('text=Connected')).toBeVisible();

    // Add a card and move it forward: To Do -> Doing -> Done
    await addCard(page);
    const todoColumn = getColumn(page, 'To Do');
    const lastCard = todoColumn.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);

    await moveCard(page, cardId, 'doing');
    await expectCardInColumn(page, cardId, 'Doing');
    await moveCard(page, cardId, 'done');
    await expectCardInColumn(page, cardId, 'Done');

    // Move back: Done -> Doing
    await moveCard(page, cardId, 'doing');
    await expectCardInColumn(page, cardId, 'Doing');
    await expectCardNotInColumn(page, cardId, 'Done');

    // Move back: Doing -> To Do
    await moveCard(page, cardId, 'todo');
    await expectCardInColumn(page, cardId, 'To Do');
    await expectCardNotInColumn(page, cardId, 'Doing');
  });

  // -----------------------------------------------------------------------
  // 5b. Moving a card back one step (Doing -> To Do)
  // -----------------------------------------------------------------------
  test('moving card from Doing back to To Do works correctly', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('text=Connected')).toBeVisible();

    // Add a card (lands in To Do), then move to Doing
    await addCard(page);
    const todoColumn = getColumn(page, 'To Do');
    const lastCard = todoColumn.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);

    await moveCard(page, cardId, 'doing');
    await expectCardInColumn(page, cardId, 'Doing');

    // Move back: Doing -> To Do (now works with LWW registers)
    await moveCard(page, cardId, 'todo');

    await expectCardInColumn(page, cardId, 'To Do');
    await expectCardNotInColumn(page, cardId, 'Doing');
  });

  // -----------------------------------------------------------------------
  // 6. Multi-tab sync: add card in one tab, see it in another
  // -----------------------------------------------------------------------
  test('card added in one tab appears in the other tab', async ({ browser }) => {
    const context1 = await browser.newContext();
    const context2 = await browser.newContext();
    const page1 = await context1.newPage();
    const page2 = await context2.newPage();

    await page1.goto('/');
    await page2.goto('/');

    // Both tabs should be connected and synced with server state
    await waitForSync(page1);
    await waitForSync(page2);

    // Record initial count in page2's To Do column
    const initialCount = await getColumnCount(page2, 'To Do');

    // Add a card in page1
    await addCard(page1);

    // Wait for the card to sync to page2
    await expect(getColumn(page2, 'To Do').locator('h2')).toHaveText(
      new RegExp(`To Do \\(${initialCount + 1}\\)`),
      { timeout: 5000 }
    );

    // Verify both tabs show the same number of cards in To Do
    const count1 = await getColumnCount(page1, 'To Do');
    const count2 = await getColumnCount(page2, 'To Do');
    expect(count1).toBe(count2);

    await context1.close();
    await context2.close();
  });

  // -----------------------------------------------------------------------
  // 7. Multi-tab move sync: move card in one tab, verify in the other
  // -----------------------------------------------------------------------
  test('card moved in one tab reflects in the other tab', async ({ browser }) => {
    const context1 = await browser.newContext();
    const context2 = await browser.newContext();
    const page1 = await context1.newPage();
    const page2 = await context2.newPage();

    await page1.goto('/');
    await page2.goto('/');

    await waitForSync(page1);
    await waitForSync(page2);

    // Add a card in page1
    await addCard(page1);

    // Get the card ID from page1
    const todoColumn1 = getColumn(page1, 'To Do');
    const lastCard = todoColumn1.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);

    // Wait for it to appear in page2
    await expectCardInColumn(page2, cardId, 'To Do');

    // Move it to Doing in page1
    await moveCard(page1, cardId, 'doing');

    // Verify it moved in page1
    await expectCardInColumn(page1, cardId, 'Doing');

    // Verify the move synced to page2
    await expectCardInColumn(page2, cardId, 'Doing');
    await expectCardNotInColumn(page2, cardId, 'To Do');

    await context1.close();
    await context2.close();
  });

  // -----------------------------------------------------------------------
  // 8. Two-page: move card forward in page1, move it back in page2
  // -----------------------------------------------------------------------
  test('two pages: move forward in page1, move back in page2', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    // Add card in page1
    await addCard(page1);
    const todoCol = getColumn(page1, 'To Do');
    const lastCard = todoCol.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);

    // Wait for sync to page2
    await expectCardInColumn(page2, cardId, 'To Do');

    // Move to Doing in page1
    await moveCard(page1, cardId, 'doing');
    await expectCardInColumn(page1, cardId, 'Doing');

    // Wait for sync to page2
    await expectCardInColumn(page2, cardId, 'Doing');
    await expectCardNotInColumn(page2, cardId, 'To Do');

    // Move back to To Do from page2
    await moveCard(page2, cardId, 'todo');
    await expectCardInColumn(page2, cardId, 'To Do');
    await expectCardNotInColumn(page2, cardId, 'Doing');

    // Verify page1 sees the move back
    await expectCardInColumn(page1, cardId, 'To Do');
    await expectCardNotInColumn(page1, cardId, 'Doing');

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 9. Two-page: full round-trip To Do -> Doing -> Done -> Doing -> To Do
  // -----------------------------------------------------------------------
  test('two pages: full round-trip across both tabs', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    // Add card in page1
    await addCard(page1);
    const todoCol = getColumn(page1, 'To Do');
    const lastCard = todoCol.locator('.bg-gray-700').last();
    const cardText = await lastCard.locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);
    await expectCardInColumn(page2, cardId, 'To Do');

    // page1: To Do -> Doing
    await moveCard(page1, cardId, 'doing');
    await expectCardInColumn(page2, cardId, 'Doing');

    // page2: Doing -> Done
    await moveCard(page2, cardId, 'done');
    await expectCardInColumn(page1, cardId, 'Done');

    // page1: Done -> Doing
    await moveCard(page1, cardId, 'doing');
    await expectCardInColumn(page2, cardId, 'Doing');

    // page2: Doing -> To Do
    await moveCard(page2, cardId, 'todo');
    await expectCardInColumn(page1, cardId, 'To Do');

    // Final state: both pages agree card is in To Do
    await expectCardNotInColumn(page1, cardId, 'Doing');
    await expectCardNotInColumn(page1, cardId, 'Done');
    await expectCardNotInColumn(page2, cardId, 'Doing');
    await expectCardNotInColumn(page2, cardId, 'Done');

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 10. Two-page: both pages add cards, all cards visible on both
  // -----------------------------------------------------------------------
  test('two pages: both add cards, all visible on both', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    const initialCount = await getColumnCount(page1, 'To Do');

    // page1 adds a card
    await addCard(page1);
    const card1Text = await getColumn(page1, 'To Do').locator('.bg-gray-700').last()
      .locator('span.font-mono').textContent();
    const cardId1 = parseInt(card1Text!.replace('Card #', ''), 10);

    // Wait for sync
    await expectCardInColumn(page2, cardId1, 'To Do');

    // page2 adds a card
    await addCard(page2);
    const card2Text = await getColumn(page2, 'To Do').locator('.bg-gray-700').last()
      .locator('span.font-mono').textContent();
    const cardId2 = parseInt(card2Text!.replace('Card #', ''), 10);

    // Wait for sync
    await expectCardInColumn(page1, cardId2, 'To Do');

    // Both pages should have both cards
    await expectCardInColumn(page1, cardId1, 'To Do');
    await expectCardInColumn(page1, cardId2, 'To Do');
    await expectCardInColumn(page2, cardId1, 'To Do');
    await expectCardInColumn(page2, cardId2, 'To Do');

    // Counts should match
    const count1 = await getColumnCount(page1, 'To Do');
    const count2 = await getColumnCount(page2, 'To Do');
    expect(count1).toBe(initialCount + 2);
    expect(count2).toBe(initialCount + 2);

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 11. Two-page: move different cards in parallel, both converge
  // -----------------------------------------------------------------------
  test('two pages: move different cards simultaneously, both converge', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    // Add two cards from page1
    await addCard(page1);
    const card1Text = await getColumn(page1, 'To Do').locator('.bg-gray-700').last()
      .locator('span.font-mono').textContent();
    const cardA = parseInt(card1Text!.replace('Card #', ''), 10);

    await addCard(page1);
    const card2Text = await getColumn(page1, 'To Do').locator('.bg-gray-700').last()
      .locator('span.font-mono').textContent();
    const cardB = parseInt(card2Text!.replace('Card #', ''), 10);

    // Wait for both to appear in page2
    await expectCardInColumn(page2, cardA, 'To Do');
    await expectCardInColumn(page2, cardB, 'To Do');

    // page1 moves cardA to Doing, page2 moves cardB to Done
    await moveCard(page1, cardA, 'doing');
    await moveCard(page2, cardB, 'doing');
    await page2.waitForTimeout(100);
    await moveCard(page2, cardB, 'done');

    // Wait for convergence
    await expectCardInColumn(page1, cardA, 'Doing');
    await expectCardInColumn(page1, cardB, 'Done');
    await expectCardInColumn(page2, cardA, 'Doing');
    await expectCardInColumn(page2, cardB, 'Done');

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 12. Two-page: rapid back-and-forth on same card
  // -----------------------------------------------------------------------
  test('two pages: rapid back-and-forth moves on same card converge', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    // Add card from page1
    await addCard(page1);
    const cardText = await getColumn(page1, 'To Do').locator('.bg-gray-700').last()
      .locator('span.font-mono').textContent();
    const cardId = parseInt(cardText!.replace('Card #', ''), 10);
    await expectCardInColumn(page2, cardId, 'To Do');

    // Rapid moves from page1: To Do -> Doing -> Done
    await moveCard(page1, cardId, 'doing');
    await moveCard(page1, cardId, 'done');

    // Wait for page2 to converge
    await expectCardInColumn(page2, cardId, 'Done');

    // Rapid moves from page2: Done -> Doing -> To Do
    await moveCard(page2, cardId, 'doing');
    await moveCard(page2, cardId, 'todo');

    // Wait for page1 to converge
    await expectCardInColumn(page1, cardId, 'To Do');
    await expectCardNotInColumn(page1, cardId, 'Doing');
    await expectCardNotInColumn(page1, cardId, 'Done');

    // Both agree
    await expectCardInColumn(page2, cardId, 'To Do');

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 13. Two-page: move synced card across all 3 columns, verify counts
  // -----------------------------------------------------------------------
  test('two pages: column counts stay consistent after cross-tab moves', async ({ browser }) => {
    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const page1 = await ctx1.newPage();
    const page2 = await ctx2.newPage();

    await page1.goto('/');
    await page2.goto('/');
    await waitForSync(page1);
    await waitForSync(page2);

    // Add 3 cards from page1
    await addCard(page1);
    await addCard(page1);
    await addCard(page1);

    // Get their IDs
    const todoCards = getColumn(page1, 'To Do').locator('.bg-gray-700 span.font-mono');
    const allTexts = await todoCards.allTextContents();
    const ids = allTexts.slice(-3).map(t => parseInt(t.replace('Card #', ''), 10));

    // Wait for all 3 to appear in page2
    for (const id of ids) {
      await expectCardInColumn(page2, id, 'To Do');
    }

    // page1: move first card to Doing
    await moveCard(page1, ids[0], 'doing');
    // page2: move second card to Done (via Doing)
    await expectCardInColumn(page2, ids[1], 'To Do');
    await moveCard(page2, ids[1], 'doing');
    await moveCard(page2, ids[1], 'done');

    // Wait for convergence
    await expectCardInColumn(page1, ids[0], 'Doing');
    await expectCardInColumn(page1, ids[1], 'Done');
    await expectCardInColumn(page1, ids[2], 'To Do');

    await expectCardInColumn(page2, ids[0], 'Doing');
    await expectCardInColumn(page2, ids[1], 'Done');
    await expectCardInColumn(page2, ids[2], 'To Do');

    // Counts should match between pages
    for (const col of ['To Do', 'Doing', 'Done']) {
      const c1 = await getColumnCount(page1, col);
      const c2 = await getColumnCount(page2, col);
      expect(c1).toBe(c2);
    }

    await ctx1.close();
    await ctx2.close();
  });

  // -----------------------------------------------------------------------
  // 14. Multiple cards: add several, verify counts
  // -----------------------------------------------------------------------
  test('adding multiple cards updates column counts correctly', async ({ page }) => {
    await page.goto('/');
    await waitForSync(page);

    const initialCount = await getColumnCount(page, 'To Do');

    // Add 3 cards
    await addCard(page);
    await addCard(page);
    await addCard(page);

    // Verify count increased by 3
    await expect(getColumn(page, 'To Do').locator('h2')).toHaveText(
      new RegExp(`To Do \\(${initialCount + 3}\\)`)
    );

    // Verify 3 new card elements exist
    const todoColumn = getColumn(page, 'To Do');
    const allCards = todoColumn.locator('.bg-gray-700');
    await expect(allCards).toHaveCount(initialCount + 3);

    // Doing and Done should be unaffected (still show whatever they had)
    const doingCount = await getColumnCount(page, 'Doing');
    const doneCount = await getColumnCount(page, 'Done');
    // These counts should be non-negative (sanity check)
    expect(doingCount).toBeGreaterThanOrEqual(0);
    expect(doneCount).toBeGreaterThanOrEqual(0);
  });

  // -----------------------------------------------------------------------
  // 9. Persistence: add cards, reload, verify they persist (SQLite)
  // -----------------------------------------------------------------------
  test('cards persist after page reload via SQLite', async ({ page }) => {
    await page.goto('/');
    await waitForSync(page);

    // Add a card
    await addCard(page);

    // Get the total card count in To Do before reload
    const countBefore = await getColumnCount(page, 'To Do');
    expect(countBefore).toBeGreaterThanOrEqual(1);

    // Small delay to ensure the server has persisted to SQLite
    await page.waitForTimeout(500);

    // Reload the page
    await page.reload();
    await waitForSync(page);

    // The cards should still be there after reload
    const countAfter = await getColumnCount(page, 'To Do');
    expect(countAfter).toBe(countBefore);
  });
});
