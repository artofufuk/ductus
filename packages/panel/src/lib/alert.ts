/**
 * Messages in Illustrator's own windows. What only informs goes to the status
 * line of the panel; a window is for what stopped the work, what would be
 * lost, and what the user has to decide.
 */
import { evalIllustratorScript, isRunningInIllustrator } from "./cep";

/** What an error says, for the status line. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What an error says to a person: without the name of its class, or "[object Object]". */
export function reasonOf(error: unknown): string {
  const text = messageOf(error).trim();
  if (!text || text === "[object Object]") return "Something went wrong.";
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/** The title says what happened in a few words, the message why and what to do. */
export async function showAlert(title: string, message: string, isError = true): Promise<void> {
  if (!isRunningInIllustrator()) return window.alert(`${title}\n\n${message}`);
  await evalIllustratorScript(`DuctusHost.showAlert(${JSON.stringify({ title, message, isError })})`).catch(() => {});
}

export async function askUser(title: string, question: string): Promise<boolean> {
  if (!isRunningInIllustrator()) return window.confirm(`${title}\n\n${question}`);
  const { yes } = await evalIllustratorScript<{ yes: boolean }>(`DuctusHost.askUser(${JSON.stringify({ title, message: question })})`);
  return yes;
}
