import type { ElectronApplication } from '@playwright/test';

export async function stubSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    const calls: unknown[] = [];
    (globalThis as unknown as { saveDialogCalls: unknown[] }).saveDialogCalls = calls;
    dialog.showSaveDialog = ((...args: unknown[]) => {
      calls.push(args.at(-1));
      return Promise.resolve({ canceled: false, filePath: target });
    });
  }, filePath);
}
