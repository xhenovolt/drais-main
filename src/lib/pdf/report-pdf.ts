/**
 * Saves the report print page as a PDF. Every report PDF goes through here, and
 * the page itself decides paper size, edges, header and footer, so the PDF is
 * the same as the browser's own print.
 */
import type { Browser } from 'puppeteer';

export async function reportPagePdf(browser: Browser, url: string, cookie?: string): Promise<Uint8Array> {
  const page = await browser.newPage();
  if (cookie) await page.setExtraHTTPHeaders({ Cookie: cookie });
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 40_000 });
  // The page adds [data-print-ready] once fonts and pictures are in and it is laid out.
  // If it never comes, save what is there: an error message is also worth seeing.
  await page.waitForSelector('[data-print-ready]', { timeout: 20_000 }).catch(() => undefined);
  await page.evaluate(() => (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts?.ready).catch(() => undefined);
  // Sent away (to sign in, for example): that page must never be saved as somebody's report.
  if (new URL(page.url()).pathname !== new URL(url).pathname) throw new Error('The report page did not open: the sign-in could not be confirmed. Please try again.');
  await page.emulateMediaType('print');
  return page.pdf({ printBackground: true, preferCSSPageSize: true, timeout: 50_000, tagged: false });
}
