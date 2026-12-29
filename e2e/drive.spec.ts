import { test, expect } from '@playwright/test';

test.describe('File Drive Browser E2E', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('folio_ui_lang', 'en');
    });
  });

  test('opens File Drive, manages settings & JSON import/export, and hides desktop-only controls', async ({ page }) => {
    await page.goto('/');

    // Open File Drive from the start screen
    const driveBtn = page.getByRole('button', { name: /file drive/i });
    await expect(driveBtn).toBeVisible();
    await driveBtn.click();

    // Both panes should be visible
    await expect(page.getByTestId('drive-scroller-left')).toBeVisible();
    await expect(page.getByTestId('drive-scroller-right')).toBeVisible();

    // Desktop-only controls must not appear in browser build
    await expect(page.getByTestId('drive-recycle-btn')).toHaveCount(0);
    await expect(page.getByTestId('drive-network-btn')).toHaveCount(0);
    await expect(page.getByTestId('drive-remote-btn')).toHaveCount(0);
    await expect(page.getByTestId('drive-start-menu-btn')).toHaveCount(0);

    // Open Settings dialog, switch theme, check Import/Export JSON, and save
    await page.getByTestId('drive-settings-btn').click();
    await expect(page.getByTestId('drive-settings-dialog')).toBeVisible();
    await page.getByTestId('drive-settings-tab-importExport').click();
    const jsonBox = page.getByTestId('drive-settings-json');
    await expect(jsonBox).toBeVisible();
    const exported = await jsonBox.inputValue();
    expect(exported).toContain('"folio-drive-settings"');
    await page.getByTestId('drive-settings-save').click();
    await expect(page.getByTestId('drive-settings-dialog')).toHaveCount(0);

    // Switch column set dropdown on left pane
    const colSet = page.getByTestId('drive-colset-left');
    await expect(colSet).toBeVisible();
    await colSet.selectOption('photos');
    await expect(colSet).toHaveValue('photos');
  });
});
