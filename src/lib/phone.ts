// North American mobile numbers to E.164 (+1XXXXXXXXXX). Canada first, so
// 10-digit numbers are assumed to be +1. Returns null for anything else.
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[^\d+]/g, "");
  const d = digits.startsWith("+") ? digits.slice(1) : digits;
  const ten = d.length === 11 && d.startsWith("1") ? d.slice(1) : d.length === 10 ? d : null;
  // NANP: area code and exchange can't start with 0 or 1.
  if (!ten || !/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return null;
  return `+1${ten}`;
}
