import type { FeeItem, TaxType } from './types';

export interface BillRow { index: number; name: string; key: string; amount: number; taxType: TaxType; usage: number | null; source: 'line' | 'vat' }
export interface BillTotals { supply: number; vat: number; taxableTotal: number; exemptTotal: number; grandTotal: number; other: number }
export type BillCheckId = 'supply' | 'taxTotal' | 'exemptTotal' | 'grandTotal';
export interface BillCheck { id: BillCheckId; label: string; left: number; right: number; ok: boolean }
export type BillIssueCode = 'month_missing' | 'month_ambiguous' | 'rows_missing' | 'row_invalid' | 'row_tax_conflict' | 'total_missing' | 'total_ambiguous' | 'other_nonzero' | 'check_failed' | 'usage_unverified' | 'vat_hidden';
export interface BillIssue { code: BillIssueCode; severity: 'error' | 'warning'; message: string }
export interface ParsedBill { month: string | null; rows: BillRow[]; totals: { [K in keyof BillTotals]: number | null }; usage: number | null; issues: BillIssue[] }
export type RowMatchStatus = 'matched' | 'ambiguous' | 'unmatched' | 'tax_mismatch';
export interface RowMatch { rowIndex: number; status: RowMatchStatus; itemId: string | null; candidateIds: string[] }
export interface ExistingEntry { itemId: string; amount: number; usage: number | null; unitPrice: number | null; amountOverridden: boolean }
export interface BillImportPreview { token: string | null; expiresAt: string | null; month: string | null; rows: BillRow[]; totals: ParsedBill['totals']; checks: BillCheck[]; issues: BillIssue[]; items: FeeItem[]; matches: RowMatch[]; existing: ExistingEntry[] }
export type RowDecision = { rowIndex: number; mode: 'existing'; itemId: string; rename: boolean } | { rowIndex: number; mode: 'new' };
export interface BillCommitInput { token: string; decisions: RowDecision[]; overwrite: boolean }
export interface BillCommitResult { month: string; createdItems: number; renamedItems: number; insertedEntries: number; updatedEntries: number }
export interface DecisionCheck { ok: boolean; blockers: { rowIndex: number | null; message: string }[]; overwriteTargets: { rowIndex: number; itemId: string; before: ExistingEntry; afterAmount: number; afterUsage: number | null }[] }

