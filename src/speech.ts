/** Group words into Conversation Relay text tokens, keeping the leading space Twilio expects between tokens. */
export function chunkSpeech(text: string, wordsPerChunk = 8): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const chunks: string[] = [];
  for (let index = 0; index < words.length; index += wordsPerChunk) {
    const piece = words.slice(index, index + wordsPerChunk).join(" ");
    chunks.push(index === 0 ? piece : ` ${piece}`);
  }
  return chunks;
}
