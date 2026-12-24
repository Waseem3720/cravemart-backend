// Pure integer-pence fee & reversal math for centralized Stripe grocery payments.
// Explicit 0 is treated as a valid override; only null/undefined inherits global defaults.

function hasExplicitValue(v) {
  return v !== null && v !== undefined && v !== '';
}

function resolveEffectiveFees(globalCfg = {}, storeSettings = {}) {
  const chargesDisabledForStore = storeSettings.charges_enabled === false;

  const hasCommOverride = hasExplicitValue(storeSettings.commission_bps);
  const globalCommBps = Number(globalCfg.default_commission_bps || 0);
  const commissionBps = chargesDisabledForStore
    ? 0
    : hasCommOverride
      ? Number(storeSettings.commission_bps)
      : (globalCfg.commission_enabled === false ? 0 : globalCommBps);

  const hasFixedOverride = hasExplicitValue(storeSettings.fixed_fee_override_pence);
  const globalFixedPence = Number(globalCfg.default_fixed_fee_pence || 0);
  const fixedFeePence = chargesDisabledForStore
    ? 0
    : hasFixedOverride
      ? Number(storeSettings.fixed_fee_override_pence)
      : (globalCfg.fixed_fee_enabled === false ? 0 : globalFixedPence);

  return {
    charges_enabled: !chargesDisabledForStore,
    commission_bps: Math.max(0, Math.min(10000, Math.trunc(commissionBps || 0))),
    commission_source: chargesDisabledForStore
      ? 'store_disabled'
      : hasCommOverride
        ? 'override'
        : globalCfg.commission_enabled === false
          ? 'global_disabled'
          : 'global',
    fixed_fee_pence: Math.max(0, Math.trunc(fixedFeePence || 0)),
    fixed_fee_source: chargesDisabledForStore
      ? 'store_disabled'
      : hasFixedOverride
        ? 'override'
        : globalCfg.fixed_fee_enabled === false
          ? 'global_disabled'
          : 'global',
    global_commission_enabled: globalCfg.commission_enabled !== false,
    global_commission_bps: Math.max(0, Math.min(10000, Math.trunc(globalCommBps || 0))),
    global_fixed_fee_enabled: globalCfg.fixed_fee_enabled !== false,
    global_fixed_fee_pence: Math.max(0, Math.trunc(globalFixedPence || 0)),
    override_commission_bps: hasCommOverride ? Number(storeSettings.commission_bps) : null,
    override_fixed_fee_pence: hasFixedOverride ? Number(storeSettings.fixed_fee_override_pence) : null,
    processing_fee_policy: 'deduct_from_store_settlement',
  };
}

function computeOrderCharges(amountPence, effective) {
  const gross = Math.max(0, Math.trunc(Number(amountPence) || 0));
  const commissionPence = effective.charges_enabled
    ? Math.round((gross * effective.commission_bps) / 10000)
    : 0;
  const fixedFeePence = effective.charges_enabled ? effective.fixed_fee_pence : 0;
  return {
    gross_pence: gross,
    commission_bps_snapshot: effective.commission_bps,
    fixed_fee_pence_snapshot: effective.fixed_fee_pence,
    commission_pence: commissionPence,
    fixed_fee_pence: fixedFeePence,
    application_fee_pence: commissionPence + fixedFeePence,
    estimated_net_before_stripe_fee_pence: Math.max(0, gross - commissionPence - fixedFeePence),
  };
}

function computeRefundReversals({
  payment,
  refundAmountPence,
  alreadyRefundedPence = 0,
  alreadyReversedCommissionPence = 0,
  alreadyReversedFixedFeePence = 0,
  refundCommissionOnRefund = true,
  refundFixedFeeOnFullRefund = false,
}) {
  const origAmount = Math.max(0, Math.trunc(Number(payment.amount_pence) || 0));
  const origComm = Math.max(0, Math.trunc(Number(payment.commission_pence) || 0));
  const origFixed = Math.max(0, Math.trunc(Number(payment.fixed_fee_pence) || 0));
  const refAmt = Math.max(0, Math.trunc(Number(refundAmountPence) || 0));
  const isFullNow = origAmount > 0 && alreadyRefundedPence + refAmt >= origAmount;

  let commissionReversalPence = 0;
  if (refundCommissionOnRefund && origAmount > 0 && origComm > 0) {
    const remainingComm = Math.max(0, origComm - alreadyReversedCommissionPence);
    commissionReversalPence = isFullNow
      ? remainingComm
      : Math.min(remainingComm, Math.round((origComm * refAmt) / origAmount));
  }

  let fixedFeeReversalPence = 0;
  if (refundFixedFeeOnFullRefund && isFullNow && origFixed > 0) {
    fixedFeeReversalPence = Math.max(0, origFixed - alreadyReversedFixedFeePence);
  }

  return {
    commission_reversal_pence: commissionReversalPence,
    fixed_fee_reversal_pence: fixedFeeReversalPence,
  };
}

function computeNetStoreAmount(payment) {
  const gross = Math.max(0, Math.trunc(Number(payment.amount_pence) || 0));
  const comm = Math.max(0, Math.trunc(Number(payment.commission_pence) || 0));
  const fixed = Math.max(0, Math.trunc(Number(payment.fixed_fee_pence) || 0));
  const stripeFee = payment.stripe_fee_pence !== null && payment.stripe_fee_pence !== undefined
    ? Math.max(0, Math.trunc(Number(payment.stripe_fee_pence)))
    : 0;
  return Math.max(0, gross - comm - fixed - stripeFee);
}

module.exports = {
  resolveEffectiveFees,
  computeOrderCharges,
  computeRefundReversals,
  computeNetStoreAmount,
};
