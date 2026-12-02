// Fix prompt 15: one payments statement for the whole site. Escrow and card/bank/USSD checkout are not
// live yet (they wait for a licensed payment partner), so nothing may say or imply that they are.
// When escrow goes live, change it here and in the escrow-aware checkout copy only.
export const PAYMENTS_STATEMENT = "Escrow is not live yet. For now, you pay the seller or provider directly.";
