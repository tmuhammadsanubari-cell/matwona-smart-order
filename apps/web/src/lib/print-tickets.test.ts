import { printTicketTexts } from './print-tickets';

describe('printTicketTexts', () => {
  it('satu halaman per tiket di iframe tersembunyi, teks tidak ditafsirkan sebagai HTML', () => {
    const print = vi.fn();
    const append = document.body.append.bind(document.body);
    const spy = vi.spyOn(document.body, 'append').mockImplementation((...nodes) => {
      append(...nodes);
      const frame = nodes[0] as HTMLIFrameElement;
      frame.contentWindow!.print = print;
      frame.contentWindow!.focus = () => {};
    });

    printTicketTexts(['<b>STRUK</b>', 'TIKET BAR']);
    printTicketTexts(['ULANG']);

    const frames = document.querySelectorAll('iframe');
    expect(frames).toHaveLength(1);
    expect([...frames[0]!.contentDocument!.querySelectorAll('pre')].map((p) => p.textContent)).toEqual(['ULANG']);
    expect(print).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});
