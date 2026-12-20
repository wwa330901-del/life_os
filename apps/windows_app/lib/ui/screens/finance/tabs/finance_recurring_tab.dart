import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/api_client.dart';
import '../../../../core/models/finance.dart';
import '../../../../state/auth_provider.dart';
import '../../../../state/finance_provider.dart';
import '../widgets/finance_format.dart';
import '../../../widgets/error_panel.dart';

/// "每月第 N 天做一次某件事" — 信用卡費/房租/訂閱這類會重複發生的交易。
/// 2026-12-20 起預設「先確認再記帳」：到了扣款日 LINE 和這頁上方都會問「扣款了嗎」，
/// 按「已扣款」才記，沒確認每天再問。關掉確認的照舊：有填金額到期自動記，沒填只提醒。
class FinanceRecurringTab extends ConsumerWidget {
  const FinanceRecurringTab({super.key, required this.spaceId});

  final String spaceId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final recurringAsync = ref.watch(financeRecurringTransactionsProvider(spaceId));
    final pending = ref.watch(financeRecurringPendingProvider(spaceId)).value ?? const <FinanceRecurringPending>[];
    final accountsAsync = ref.watch(financeAccountsProvider(spaceId));
    final categoriesAsync = ref.watch(financeCategoriesProvider(spaceId));

    final accounts = accountsAsync.value ?? const [];
    final categories = categoriesAsync.value ?? const [];
    final accountNameOf = {for (final a in accounts) a.id: a.name};
    final categoryById = {for (final c in categories) c.id: c};
    final categoryNameOf = {
      for (final c in categories)
        c.id: c.parentId == null ? c.name : '${c.name}（${categoryById[c.parentId]?.name ?? ''}）',
    };

    return Scaffold(
      floatingActionButton: accounts.isEmpty
          ? null
          : FloatingActionButton.extended(
              onPressed: () => _openEditor(context, ref, accounts, categories, null),
              icon: const Icon(Icons.add),
              label: const Text('新增定期交易'),
            ),
      body: accounts.isEmpty
          ? const Center(child: Text('要先在「帳戶」分頁新增至少一個帳戶'))
          : recurringAsync.when(
              data: (items) {
                if (items.isEmpty) {
                  return const Center(
                    child: Text('還沒有任何定期交易\n例如每月要繳的信用卡費、房租、訂閱', textAlign: TextAlign.center),
                  );
                }
                return ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
                  itemCount: pending.length + items.length,
                  separatorBuilder: (_, _) => const SizedBox(height: 8),
                  itemBuilder: (context, index) {
                    if (index < pending.length) return _pendingCard(context, ref, pending[index]);
                    final r = items[index - pending.length];
                    return Card(
                      child: ListTile(
                        leading: Icon(_iconFor(r.type), color: r.active ? null : Theme.of(context).disabledColor),
                        title: Text(
                          _titleFor(r, accountNameOf, categoryNameOf),
                          style: r.active ? null : TextStyle(color: Theme.of(context).disabledColor),
                        ),
                        subtitle: Text(
                          '每月 ${r.dayOfMonth} 日'
                          '${r.holidayAdjustment == FinanceRecurringHolidayAdjustment.none ? '' : '（遇假日${r.holidayAdjustment.label}）'}'
                          '${_modeText(r)}'
                          '${!r.active ? ' · 已停用' : ''}'
                          '${r.active && r.pendingConfirm ? '\n⏳ 這期還沒確認' : ''}'
                          '${r.active && !r.pendingConfirm && r.firedThisMonth && r.thisMonthDate != null ? '\n✓ ${r.thisMonthDate!.month}/${r.thisMonthDate!.day} ${_firedText(r)}' : ''}'
                          '${r.active && r.nextDate != null ? '${r.firedThisMonth ? '・' : '\n'}下次 ${r.nextDate!.month}/${r.nextDate!.day}' : ''}',
                        ),
                        trailing: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Switch(
                              value: r.active,
                              onChanged: (value) => _toggleActive(context, ref, r, value),
                            ),
                            IconButton(
                              tooltip: '編輯',
                              icon: const Icon(Icons.edit_outlined, size: 18),
                              onPressed: () => _openEditor(context, ref, accounts, categories, r),
                            ),
                            IconButton(
                              tooltip: '刪除',
                              icon: const Icon(Icons.delete_outline, size: 18),
                              onPressed: () => _delete(context, ref, r),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                );
              },
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (error, _) => ErrorPanel(error: error, onRetry: () => ref.invalidate(financeRecurringTransactionsProvider(spaceId))),
            ),
    );
  }

  String _modeText(FinanceRecurringTransaction r) {
    if (r.requireConfirm) {
      return r.amount == null ? '（金額不固定，到期問你金額）' : '（確認後記帳 ${formatAmount(r.amount!)}）';
    }
    return r.amount == null ? '（金額不固定，到期只提醒）' : '（自動記帳 ${formatAmount(r.amount!)}）';
  }

  String _firedText(FinanceRecurringTransaction r) {
    if (r.requireConfirm) return '已處理';
    return r.amount == null ? '已提醒' : '已自動記帳';
  }

  /// 「待確認」卡片：已扣款／金額不一樣／這期沒有。
  Widget _pendingCard(BuildContext context, WidgetRef ref, FinanceRecurringPending p) {
    final scheme = Theme.of(context).colorScheme;
    final where = p.type == FinanceTransactionType.transfer ? '${p.accountName} → ${p.toAccountName ?? ''}' : p.accountName;
    return Card(
      color: scheme.tertiaryContainer,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '⏳ 待確認：${p.label}${p.amount == null ? '' : ' ${formatAmount(p.amount!)}'}',
              style: Theme.of(context).textTheme.titleSmall?.copyWith(color: scheme.onTertiaryContainer),
            ),
            const SizedBox(height: 4),
            Text(
              '$where・${p.dueDate.month}/${p.dueDate.day}　${p.verb}了嗎？確認有${p.verb}再按，才會記帳。',
              style: TextStyle(color: scheme.onTertiaryContainer),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 4,
              children: [
                if (p.amount != null)
                  FilledButton(onPressed: () => _confirmPending(context, ref, p, null), child: Text('已${p.verb}')),
                if (p.amount != null)
                  OutlinedButton(onPressed: () => _confirmPendingWithAmount(context, ref, p), child: const Text('金額不一樣'))
                else
                  FilledButton(onPressed: () => _confirmPendingWithAmount(context, ref, p), child: Text('已${p.verb}，輸入金額')),
                TextButton(onPressed: () => _skipPending(context, ref, p), child: const Text('這期沒有')),
              ],
            ),
          ],
        ),
      ),
    );
  }

  void _invalidateAfterRecord(WidgetRef ref) {
    ref
      ..invalidate(financeRecurringPendingProvider(spaceId))
      ..invalidate(financeRecurringTransactionsProvider(spaceId))
      ..invalidate(financeAccountsProvider(spaceId))
      ..invalidate(financeTransactionsProvider)
      ..invalidate(financeSummaryProvider);
  }

  Future<void> _confirmPending(BuildContext context, WidgetRef ref, FinanceRecurringPending p, double? amount) async {
    try {
      final message = await ref.read(apiClientProvider).confirmFinanceRecurringPending(spaceId: spaceId, id: p.id, amount: amount);
      _invalidateAfterRecord(ref);
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    } on ApiException catch (e) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
    }
  }

  Future<void> _confirmPendingWithAmount(BuildContext context, WidgetRef ref, FinanceRecurringPending p) async {
    final amount = await showDialog<double>(context: context, builder: (_) => _PendingAmountDialog(pending: p));
    if (amount == null || !context.mounted) return;
    await _confirmPending(context, ref, p, amount);
  }

  Future<void> _skipPending(BuildContext context, WidgetRef ref, FinanceRecurringPending p) async {
    try {
      final message = await ref.read(apiClientProvider).skipFinanceRecurringPending(spaceId: spaceId, id: p.id);
      _invalidateAfterRecord(ref);
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
    } on ApiException catch (e) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
    }
  }

  // 定期交易 can only ever be 收入/支出/轉帳 (借貸/代墊 aren't recurring-entry
  // concepts) — the wildcard just satisfies the shared enum's exhaustiveness
  // check, never actually reached in practice.
  IconData _iconFor(FinanceTransactionType type) => switch (type) {
    FinanceTransactionType.income => Icons.arrow_downward,
    FinanceTransactionType.expense => Icons.arrow_upward,
    FinanceTransactionType.transfer => Icons.swap_horiz,
    _ => Icons.swap_horiz,
  };

  String _titleFor(
    FinanceRecurringTransaction r,
    Map<String, String> accountNameOf,
    Map<String, String> categoryNameOf,
  ) {
    if (r.note != null && r.note!.isNotEmpty) return r.note!;
    final accountName = accountNameOf[r.accountId] ?? '?';
    if (r.type == FinanceTransactionType.transfer) {
      final toName = accountNameOf[r.toAccountId] ?? '?';
      return '$accountName → $toName';
    }
    final categoryName = r.categoryId == null ? '未分類' : (categoryNameOf[r.categoryId] ?? '未分類');
    return '$categoryName · $accountName';
  }

  void _invalidate(WidgetRef ref) {
    ref.invalidate(financeRecurringTransactionsProvider(spaceId));
  }

  Future<void> _toggleActive(
    BuildContext context,
    WidgetRef ref,
    FinanceRecurringTransaction r,
    bool active,
  ) async {
    try {
      await ref
          .read(apiClientProvider)
          .updateFinanceRecurringTransaction(spaceId: spaceId, id: r.id, active: active);
      _invalidate(ref);
    } on ApiException catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
      }
    }
  }

  Future<void> _delete(BuildContext context, WidgetRef ref, FinanceRecurringTransaction r) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('刪除定期交易'),
        content: const Text('確定要刪除這筆定期交易嗎？這個動作無法復原。'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('刪除')),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;

    try {
      await ref.read(apiClientProvider).deleteFinanceRecurringTransaction(spaceId: spaceId, id: r.id);
      _invalidate(ref);
    } on ApiException catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
      }
    }
  }

  Future<void> _openEditor(
    BuildContext context,
    WidgetRef ref,
    List<FinanceAccount> accounts,
    List<FinanceCategory> categories,
    FinanceRecurringTransaction? existing,
  ) async {
    final result = await showDialog<_RecurringEditorResult>(
      context: context,
      builder: (_) => _RecurringEditorDialog(accounts: accounts, categories: categories, existing: existing),
    );
    if (result == null || !context.mounted) return;

    try {
      final api = ref.read(apiClientProvider);
      if (existing == null) {
        await api.createFinanceRecurringTransaction(
          spaceId: spaceId,
          type: result.type,
          amount: result.amount,
          accountId: result.accountId,
          toAccountId: result.toAccountId,
          categoryId: result.categoryId,
          dayOfMonth: result.dayOfMonth,
          holidayAdjustment: result.holidayAdjustment,
          note: result.note,
          requireConfirm: result.requireConfirm,
        );
      } else {
        await api.updateFinanceRecurringTransaction(
          spaceId: spaceId,
          id: existing.id,
          type: result.type,
          amount: result.amount,
          clearAmount: result.amount == null,
          accountId: result.accountId,
          toAccountId: result.type == FinanceTransactionType.transfer ? result.toAccountId : null,
          categoryId: result.categoryId,
          dayOfMonth: result.dayOfMonth,
          holidayAdjustment: result.holidayAdjustment,
          note: result.note ?? '',
          requireConfirm: result.requireConfirm,
        );
      }
      _invalidate(ref);
    } on ApiException catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
      }
    }
  }
}

/// 待確認「金額不一樣」：輸入這期實際金額。
class _PendingAmountDialog extends StatefulWidget {
  const _PendingAmountDialog({required this.pending});

  final FinanceRecurringPending pending;

  @override
  State<_PendingAmountDialog> createState() => _PendingAmountDialogState();
}

class _PendingAmountDialogState extends State<_PendingAmountDialog> {
  late final _controller = TextEditingController(text: widget.pending.amount?.toStringAsFixed(0) ?? '');
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    final value = double.tryParse(_controller.text.trim().replaceAll(',', ''));
    if (value == null || value <= 0) {
      setState(() => _error = '金額只能打數字，而且要大於 0');
      return;
    }
    Navigator.of(context).pop(value);
  }

  @override
  Widget build(BuildContext context) {
    final p = widget.pending;
    return AlertDialog(
      title: Text('實際${p.verb}金額'),
      content: TextField(
        controller: _controller,
        autofocus: true,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        decoration: InputDecoration(labelText: '${p.label} 這期的金額', errorText: _error),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('取消')),
        FilledButton(onPressed: _submit, child: const Text('記帳')),
      ],
    );
  }
}

class _RecurringEditorResult {
  const _RecurringEditorResult({
    required this.type,
    required this.amount,
    required this.accountId,
    required this.toAccountId,
    required this.categoryId,
    required this.dayOfMonth,
    required this.holidayAdjustment,
    required this.note,
    required this.requireConfirm,
  });

  final FinanceTransactionType type;
  final double? amount;
  final String accountId;
  final String? toAccountId;
  final String? categoryId;
  final int dayOfMonth;
  final FinanceRecurringHolidayAdjustment holidayAdjustment;
  final String? note;
  final bool requireConfirm;
}

class _RecurringEditorDialog extends StatefulWidget {
  const _RecurringEditorDialog({required this.accounts, required this.categories, this.existing});

  final List<FinanceAccount> accounts;
  final List<FinanceCategory> categories;
  final FinanceRecurringTransaction? existing;

  @override
  State<_RecurringEditorDialog> createState() => _RecurringEditorDialogState();
}

class _RecurringEditorDialogState extends State<_RecurringEditorDialog> {
  late FinanceTransactionType _type = widget.existing?.type ?? FinanceTransactionType.expense;
  late String? _accountId = widget.existing?.accountId ?? widget.accounts.firstOrNull?.id;
  late String? _toAccountId = widget.existing?.toAccountId;
  late String? _categoryId = widget.existing?.categoryId;
  late final _amountController = TextEditingController(
    text: widget.existing?.amount == null ? '' : widget.existing!.amount!.toStringAsFixed(0),
  );
  late DateTime _pickedDate = _initialPickedDate();
  late FinanceRecurringHolidayAdjustment _holidayAdjustment =
      widget.existing?.holidayAdjustment ?? FinanceRecurringHolidayAdjustment.none;
  late final _noteController = TextEditingController(text: widget.existing?.note ?? '');
  late bool _requireConfirm = widget.existing?.requireConfirm ?? true;

  /// existing.dayOfMonth is just a 1-31 number (no month attached) — pin it
  /// to the current year/month so the date picker has something concrete to
  /// show, clamped in case the current month is shorter than that day.
  DateTime _initialPickedDate() {
    final now = DateTime.now();
    final day = widget.existing?.dayOfMonth ?? now.day;
    final lastDayOfMonth = DateTime(now.year, now.month + 1, 0).day;
    return DateTime(now.year, now.month, day > lastDayOfMonth ? lastDayOfMonth : day);
  }

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final picked = await showDatePicker(
      context: context,
      initialDate: _pickedDate,
      firstDate: DateTime(now.year - 1),
      lastDate: DateTime(now.year + 5),
    );
    if (picked != null) setState(() => _pickedDate = picked);
  }

  @override
  void dispose() {
    _amountController.dispose();
    _noteController.dispose();
    super.dispose();
  }

  List<FinanceCategory> get _categoriesForType => widget.categories.leaves
      .where((c) => (_type == FinanceTransactionType.income) == (c.kind == FinanceCategoryKind.income))
      .toList();

  String _categoryLabel(FinanceCategory category) {
    if (category.parentId == null) return category.name;
    final parent = widget.categories.where((c) => c.id == category.parentId).firstOrNull;
    return parent == null ? category.name : '${category.name}（${parent.name}）';
  }

  void _submit() {
    final accountId = _accountId;
    if (accountId == null) return;
    if (_type == FinanceTransactionType.transfer && (_toAccountId == null || _toAccountId == accountId)) {
      return;
    }
    final amountText = _amountController.text.trim();
    final amount = amountText.isEmpty ? null : double.tryParse(amountText);
    if (amountText.isNotEmpty && (amount == null || amount <= 0)) return;

    Navigator.of(context).pop(
      _RecurringEditorResult(
        type: _type,
        amount: amount,
        accountId: accountId,
        toAccountId: _type == FinanceTransactionType.transfer ? _toAccountId : null,
        categoryId: _type == FinanceTransactionType.transfer ? null : _categoryId,
        dayOfMonth: _pickedDate.day,
        holidayAdjustment: _holidayAdjustment,
        note: _noteController.text.trim().isEmpty ? null : _noteController.text.trim(),
        requireConfirm: _requireConfirm,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.existing == null ? '新增定期交易' : '編輯定期交易'),
      content: SizedBox(
        width: 360,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SegmentedButton<FinanceTransactionType>(
                segments: const [
                  ButtonSegment(value: FinanceTransactionType.expense, label: Text('支出')),
                  ButtonSegment(value: FinanceTransactionType.income, label: Text('收入')),
                  ButtonSegment(value: FinanceTransactionType.transfer, label: Text('轉帳')),
                ],
                selected: {_type},
                onSelectionChanged: (selection) => setState(() {
                  _type = selection.first;
                  _categoryId = null;
                }),
              ),
              const SizedBox(height: 12),
              InkWell(
                onTap: _pickDate,
                child: InputDecorator(
                  decoration: const InputDecoration(
                    labelText: '日期',
                    helperText: '選一天，之後每月同一天自動觸發（超過當月天數會用當月最後一天）',
                    suffixIcon: Icon(Icons.calendar_today_outlined, size: 18),
                  ),
                  child: Text('${_pickedDate.year}年${_pickedDate.month}月${_pickedDate.day}日'),
                ),
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<FinanceRecurringHolidayAdjustment>(
                initialValue: _holidayAdjustment,
                decoration: const InputDecoration(labelText: '遇假日（週末或國定假日）'),
                items: FinanceRecurringHolidayAdjustment.values
                    .map((a) => DropdownMenuItem(value: a, child: Text(a.label)))
                    .toList(),
                onChanged: (value) {
                  if (value != null) setState(() => _holidayAdjustment = value);
                },
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _amountController,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(
                  labelText: '金額（選填）',
                  helperText: '不填＝每期金額不一樣（例如水電費）',
                ),
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _accountId,
                decoration: InputDecoration(
                  labelText: _type == FinanceTransactionType.transfer ? '從帳戶' : '帳戶',
                ),
                items: widget.accounts
                    .map((a) => DropdownMenuItem(value: a.id, child: Text(a.name)))
                    .toList(),
                onChanged: (value) => setState(() => _accountId = value),
              ),
              if (_type == FinanceTransactionType.transfer) ...[
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: _toAccountId,
                  decoration: const InputDecoration(labelText: '到帳戶'),
                  items: widget.accounts
                      .where((a) => a.id != _accountId)
                      .map((a) => DropdownMenuItem(value: a.id, child: Text(a.name)))
                      .toList(),
                  onChanged: (value) => setState(() => _toAccountId = value),
                ),
              ] else ...[
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: _categoriesForType.any((c) => c.id == _categoryId) ? _categoryId : null,
                  decoration: const InputDecoration(labelText: '分類'),
                  items: _categoriesForType
                      .map((c) => DropdownMenuItem(value: c.id, child: Text(_categoryLabel(c))))
                      .toList(),
                  onChanged: (value) => setState(() => _categoryId = value),
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: _noteController,
                decoration: const InputDecoration(labelText: '名稱／備註（選填，例如「信用卡費」）'),
              ),
              const SizedBox(height: 8),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _requireConfirm,
                onChanged: (value) => setState(() => _requireConfirm = value),
                title: const Text('扣款前先問我確認'),
                subtitle: Text(
                  _requireConfirm
                      ? '到了扣款日 LINE 會問你，按「已扣款」才記帳；沒確認每天再問'
                      : '到了扣款日直接記帳（沒填金額就只提醒）',
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('取消')),
        FilledButton(onPressed: _submit, child: const Text('儲存')),
      ],
    );
  }
}
