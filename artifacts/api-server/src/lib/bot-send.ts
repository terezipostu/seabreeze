import type { BotServices } from "./bot-intake";
import type { BotReply } from "./bot-transport";

/**
 * A message that carries a PDF: the document is a live link in the text, «PDF sənədi: …», never an attached file — ONE message.
 * The link is the signed address of the request's CURRENT document (it is drawn from the data on every opening, so an edit or a
 * new approval shows at once). A message without a public address goes without the line; a failure of the SEND is the caller's.
 */
export const pdfLine = (url: string) => `PDF sənədi: ${url}`;

export async function sendBotReply(services: BotServices, phoneId: string, to: string, reply: BotReply): Promise<string | null> {
  if (!reply.pdf) return services.transport.send(phoneId, to, reply);
  const { pdf, ...rest } = reply;
  return services.transport.send(phoneId, to, pdf.url ? { ...rest, text: `${rest.text}\n\n${pdfLine(pdf.url)}` } : rest);
}
