// UPI apps refuse payment links and gallery QR codes for personal accounts above this amount.
export const UPI_LINK_LIMIT = 2000;

export const hasBank = (settings) =>
  settings.bank_show === 'true' && !!settings.bank_account_number && !!settings.bank_ifsc && !!settings.bank_account_name;

// One WhatsApp line with the bank account, only for amounts above the UPI limit
export const bankLine = (settings, amount) =>
  Number(amount) > UPI_LINK_LIMIT && hasBank(settings)
    ? `\n🏦 A/c: ${settings.bank_account_number} | IFSC: ${settings.bank_ifsc} | ${settings.bank_account_name}`
    : '';
