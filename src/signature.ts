import twilio from "twilio";

export function twilioSignatureValid(input: {
  authToken: string | undefined;
  signature: string | undefined;
  url: string;
  params: Record<string, string>;
  required: boolean;
}): boolean {
  if (!input.required || !input.authToken) return !input.required;
  if (!input.signature) return false;
  return twilio.validateRequest(input.authToken, input.signature, input.url, input.params);
}

export function expectedTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): string {
  return twilio.getExpectedTwilioSignature(authToken, url, params);
}
