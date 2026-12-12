const FRAME_ID = 'ticket-print-frame';

const PRINT_CSS =
  '@page{margin:0}body{margin:0;font:12px/1.45 monospace}pre{margin:0;padding:4mm;white-space:pre-wrap;break-after:page}pre:last-child{break-after:auto}';

/** Cetak teks tiket lewat iframe tersembunyi: satu dialog cetak, satu halaman per tiket. */
export function printTicketTexts(texts: string[]) {
  document.getElementById(FRAME_ID)?.remove();
  const frame = document.createElement('iframe');
  frame.id = FRAME_ID;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(frame);

  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) return;
  const style = doc.createElement('style');
  style.textContent = PRINT_CSS;
  doc.head.append(style);
  for (const text of texts) {
    const page = doc.createElement('pre');
    page.textContent = text;
    doc.body.append(page);
  }
  win.focus();
  win.print();
}
