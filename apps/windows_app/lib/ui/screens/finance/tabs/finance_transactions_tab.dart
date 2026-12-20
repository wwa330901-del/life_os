import 'package:collection/collection.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../core/api_client.dart';
import '../../../../core/models/finance.dart';
import '../../../../state/auth_provider.dart';
import '../../../../state/finance_provider.dart';
import '../widgets/finance_format.dart';
import '../widgets/finance_month_selector.dart';
import '../widgets/receipt_picker.dart';
import '../../../widgets/error_panel.dart';

class FinanceTransactionsTab extends ConsumerStatefulWidget {
  const FinanceTransactionsTab({super.key, required this.spaceId});

  final String spaceId;

  @override
  ConsumerState<FinanceTransactionsTab> createState() => _FinanceTransactionsTabState();
}

class _FinanceTransactionsTabState extends ConsumerState<FinanceTransactionsTab> {
  late String _month = currentMonthKey();

  @override
  Widget build(BuildContext context) {
    final query = (spaceId: widget.spaceId, month: _month);
    final transactionsAsync = ref.watch(financeTransactionsProvider(query));
    final accountsAsync = ref.watch(financeAccountsProvider(widget.spaceId));
    final categoriesAsync = ref.watch(financeCategoriesProvider(widget.spaceId));

    final accounts = accountsAsync.value ?? const [];
    final categories = categoriesAsync.value ?? const [];
    final accountNameOf = {for (final a in accounts) a.id: a.name};
    final categoryById = {for (final c in categories) c.id: c};
    // 交易明細 shows both levels ("早餐（飲食）") — everywhere else
    // (總覽/預算) only ever shows the 母分類 rollup.
    final categoryNameOf = {
      for (final c in categories)
        c.id: c.parentId == null ? c.name : '${c.name}（${categoryById[c.parentId]?.name ?? ''}）',
    };

    return Scaffold(
      floatingActionButton: (accounts.isEmpty)
          ? null
          : FloatingActionButton.extended(
              onPressed: () => _openEditor(context, accounts, categories, null),
              icon: const Icon(Icons.add),
              label: const Text('新增交易'),
            ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 8),
            child: FinanceMonthSelector(
              month: _month,
              onChanged: (m) => setState(() => _month = m),
            ),
          ),
          if (accounts.isEmpty)
            const Expanded(child: Center(child: Text('要先在「帳戶」分頁新增至少一個帳戶，才能記交易')))
          else
            Expanded(
              child: transactionsAsync.when(
                data: (transactions) {
                  if (transactions.isEmpty) {
                    return const Center(child: Text('這個月還沒有任何交易'));
                  }
                  return ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 96),
                    itemCount: transactions.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 8),
                    itemBuilder: (context, index) {
                      final t = transactions[index];
                      return Card(
                        child: ListTile(
                          leading: Icon(_iconFor(t.type)),
                          title: Text(_titleFor(t, accountNameOf, categoryNameOf)),
                          subtitle: Text(
                            '${t.date.month}/${t.date.day}'
                            '${t.note != null && t.note!.isNotEmpty ? ' · ${t.note}' : ''}',
                          ),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Text(
                                '${t.type == FinanceTransactionType.income ? '+' : t.type == FinanceTransactionType.expense ? '-' : ''}'
                                '${formatAmount(t.amount)}',
                                style: Theme.of(context).textTheme.titleMedium?.copyWith(
                                  color: t.type == FinanceTransactionType.income
                                      ? Colors.green
                                      : t.type == FinanceTransactionType.expense
                                      ? Theme.of(context).colorScheme.error
                                      : null,
                                ),
                              ),
                              IconButton(
                                icon: const Icon(Icons.edit_outlined, size: 18),
                                onPressed: () => _openEditor(context, accounts, categories, t),
                              ),
                              IconButton(
                                icon: const Icon(Icons.delete_outline, size: 18),
                                onPressed: () => _delete(context, t),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  );
                },
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (error, _) => ErrorPanel(error: error, onRetry: () => ref.invalidate(financeTransactionsProvider(query))),
              ),
            ),
        ],
      ),
    );
  }

  // 借貸/代墊 transactions show up here too (real cash moved) — see
  // FinanceLoansTab/FinanceAdvancesTab for the actual 借貸/代墊 management
  // screens; this list just needs to render them sensibly alongside
  // ordinary 收入/支出/轉帳 entries, not manage them.
  IconData _iconFor(FinanceTransactionType type) => switch (type) {
    FinanceTransactionType.income => Icons.arrow_downward,
    FinanceTransactionType.expense => Icons.arrow_upward,
    FinanceTransactionType.transfer => Icons.swap_horiz,
    FinanceTransactionType.loanOut => Icons.call_made,
    FinanceTransactionType.loanIn => Icons.call_received,
    FinanceTransactionType.advanceOut => Icons.request_quote_outlined,
    FinanceTransactionType.advanceIn => Icons.request_quote,
  };

  String _titleFor(
    FinanceTransaction t,
    Map<String, String> accountNameOf,
    Map<String, String> categoryNameOf,
  ) {
    final accountName = accountNameOf[t.accountId] ?? '?';
    if (t.type == FinanceTransactionType.transfer) {
      final toName = accountNameOf[t.toAccountId] ?? '?';
      return '$accountName → $toName';
    }
    if (t.type == FinanceTransactionType.loanOut ||
        t.type == FinanceTransactionType.loanIn ||
        t.type == FinanceTransactionType.advanceOut ||
        t.type == FinanceTransactionType.advanceIn) {
      // Counterparty/借貸標題 lives on the FinanceLoan/FinanceAdvance row,
      // not this transaction — 借貸/代墊 分頁 has the full detail, this list
      // just shows the type label + note (if any) + account.
      final label = t.note?.isNotEmpty == true ? t.note! : t.type.label;
      return '$label · $accountName';
    }
    final categoryName = t.categoryId == null ? '未分類' : (categoryNameOf[t.categoryId] ?? '未分類');
    return '$categoryName · $accountName';
  }

  void _invalidate() {
    ref.invalidate(financeTransactionsProvider((spaceId: widget.spaceId, month: _month)));
    ref.invalidate(financeAccountsProvider(widget.spaceId));
  }

  Future<void> _delete(BuildContext context, FinanceTransaction transaction) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('刪除交易'),
        content: const Text('確定要刪除這筆交易嗎？這個動作無法復原。'),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text('刪除')),
        ],
      ),
    );
    if (confirmed != true || !context.mounted) return;

    try {
      await ref
          .read(apiClientProvider)
          .deleteFinanceTransaction(spaceId: widget.spaceId, transactionId: transaction.id);
      _invalidate();
    } on ApiException catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
      }
    }
  }

  Future<void> _openEditor(
    BuildContext context,
    List<FinanceAccount> accounts,
    List<FinanceCategory> categories,
    FinanceTransaction? existing,
  ) async {
    final result = await showDialog<_TransactionEditorResult>(
      context: context,
      builder: (_) => _TransactionEditorDialog(
        accounts: accounts,
        categories: categories,
        existing: existing,
        // 新增時可以拍收據自動填（2026-12-20）。
        readReceipt: existing == null
            ? (image) => ref
                  .read(apiClientProvider)
                  .readReceipt(spaceId: widget.spaceId, imageBase64: image.base64, mimeType: image.mimeType)
            : null,
      ),
    );
    if (result == null || !context.mounted) return;

    try {
      final api = ref.read(apiClientProvider);
      if (existing == null) {
        await api.createFinanceTransaction(
          spaceId: widget.spaceId,
          type: result.type,
          amount: result.amount,
          accountId: result.accountId,
          toAccountId: result.toAccountId,
          categoryId: result.categoryId,
          date: result.date,
          note: result.note,
        );
      } else {
        await api.updateFinanceTransaction(
          spaceId: widget.spaceId,
          transactionId: existing.id,
          type: result.type,
          amount: result.amount,
          accountId: result.accountId,
          toAccountId: result.toAccountId,
          categoryId: result.categoryId,
          date: result.date,
          note: result.note,
        );
      }
      _invalidate();
      if (!result.date.isSameMonth(DateTime.parse('$_month-01'))) {
        setState(() => _month = FinanceMonthSelector.monthKeyOf(result.date));
      }
      if (context.mounted) {
        await _warnIfOverBudget(context, result);
      }
    } on ApiException catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(errorSnackBar(e));
      }
    }
  }

  /// After saving an expense against a budgeted category, checks whether
  /// that category's spend for the transaction's own month has now crossed
  /// its monthly budget — the progress bar on the 總覽 tab only shows this
  /// passively when the user happens to look, so a transaction that pushes
  /// a category over gets a proactive warning right when it happens.
  Future<void> _warnIfOverBudget(BuildContext context, _TransactionEditorResult result) async {
    if (result.type != FinanceTransactionType.expense || result.categoryId == null) return;
    final month = FinanceMonthSelector.monthKeyOf(result.date);
    try {
      final statuses = await ref
          .read(apiClientProvider)
          .financeBudgetStatus(spaceId: widget.spaceId, month: month);
      final status = statuses.firstWhereOrNull((s) => s.categoryId == result.categoryId);
      if (status == null || status.spent <= status.monthlyAmount) return;
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '「${status.categoryName}」本月已超出預算'
            '（已花費 ${formatAmount(status.spent)} / 預算 ${formatAmount(status.monthlyAmount)}）',
          ),
          backgroundColor: Theme.of(context).colorScheme.error,
        ),
      );
    } on ApiException {
      // Budget status is a courtesy check on top of an already-saved
      // transaction — a failure here shouldn't block or scare the user.
    }
  }
}

extension on DateTime {
  bool isSameMonth(DateTime other) => year == other.year && month == other.month;
}

class _TransactionEditorResult {
  const _TransactionEditorResult({
    required this.type,
    required this.amount,
    required this.accountId,
    required this.toAccountId,
    required this.categoryId,
    required this.date,
    required this.note,
  });

  final FinanceTransactionType type;
  final double amount;
  final String accountId;
  final String? toAccountId;
  final String? categoryId;
  final DateTime date;
  final String? note;
}

class _TransactionEditorDialog extends StatefulWidget {
  const _TransactionEditorDialog({required this.accounts, required this.categories, this.existing, this.readReceipt});

  final List<FinanceAccount> accounts;
  final List<FinanceCategory> categories;
  final FinanceTransaction? existing;
  final Future<ReceiptAnalysis> Function(ReceiptImage image)? readReceipt;

  @override
  State<_TransactionEditorDialog> createState() => _TransactionEditorDialogState();
}

class _TransactionEditorDialogState extends State<_TransactionEditorDialog> {
  late FinanceTransactionType _type = widget.existing?.type ?? FinanceTransactionType.expense;
  late String? _accountId = widget.existing?.accountId ?? widget.accounts.firstOrNull?.id;
  late String? _toAccountId = widget.existing?.toAccountId;
  late String? _categoryId = widget.existing?.categoryId;
  String? _amountError;
  late DateTime _date = widget.existing?.date ?? DateTime.now();
  late final _amountController = TextEditingController(
    text: widget.existing == null ? '' : widget.existing!.amount.toStringAsFixed(0),
  );
  late final _noteController = TextEditingController(text: widget.existing?.note ?? '');
  bool _readingReceipt = false;
  String? _receiptMessage;
  bool _receiptFailed = false;

  /// 拍收據：讀出金額、日期、分類、備註填進來，帳戶照收據上的付款方式先選好，使用者確認後按儲存。
  Future<void> _fromReceipt() async {
    final read = widget.readReceipt;
    if (read == null) return;
    final image = await pickReceiptImage(context);
    if (image == null || !mounted) return;
    setState(() {
      _readingReceipt = true;
      _receiptMessage = null;
    });
    try {
      final r = await read(image);
      if (!mounted) return;
      setState(() {
        _type = FinanceTransactionType.expense;
        _amountController.text = r.amount.toStringAsFixed(0);
        _amountError = null;
        _date = r.date;
        _categoryId = _categoriesForType.any((c) => c.id == r.categoryId) ? r.categoryId : null;
        if (r.note != null) _noteController.text = r.note!;
        final preferred = _preferredAccountType(r.paymentMethod);
        final match = preferred == null ? null : widget.accounts.where((a) => a.type == preferred).firstOrNull;
        if (match != null) _accountId = match.id;
        _receiptFailed = false;
        _receiptMessage = '已從收據填好，確認帳戶後按「儲存」';
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _receiptFailed = true;
        _receiptMessage = e.message;
      });
    } finally {
      if (mounted) setState(() => _readingReceipt = false);
    }
  }

  FinanceAccountType? _preferredAccountType(String? paymentMethod) {
    if (paymentMethod == null) return null;
    if (RegExp('信用卡|刷卡|visa|master|jcb', caseSensitive: false).hasMatch(paymentMethod)) {
      return FinanceAccountType.creditCard;
    }
    if (paymentMethod.contains('現金')) return FinanceAccountType.cash;
    return null;
  }

  @override
  void dispose() {
    _amountController.dispose();
    _noteController.dispose();
    super.dispose();
  }

  /// Only leaf categories are ever pickable here — a 母分類 with children
  /// isn't a valid classification on its own (see FinanceCategoryTree).
  List<FinanceCategory> get _categoriesForType => widget.categories.leaves
      .where(
        (c) =>
            (_type == FinanceTransactionType.income) == (c.kind == FinanceCategoryKind.income),
      )
      .toList();

  /// "早餐（飲食）" for a 子分類, just "交通" for a childless 母分類.
  String _categoryLabel(FinanceCategory category) {
    if (category.parentId == null) return category.name;
    final parent = widget.categories.where((c) => c.id == category.parentId).firstOrNull;
    return parent == null ? category.name : '${category.name}（${parent.name}）';
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked == null) return;
    setState(() => _date = picked);
  }

  void _submit() {
    final accountId = _accountId;
    if (accountId == null) return;
    final amount = double.tryParse(_amountController.text.replaceAll(',', '').trim());
    if (amount == null || amount <= 0) {
      setState(() => _amountError = amount == null ? '金額只能打數字，例如 180' : '金額要大於 0');
      return;
    }
    if (_amountError != null) setState(() => _amountError = null);
    if (_type == FinanceTransactionType.transfer && (_toAccountId == null || _toAccountId == accountId)) {
      return;
    }

    Navigator.of(context).pop(
      _TransactionEditorResult(
        type: _type,
        amount: amount,
        accountId: accountId,
        toAccountId: _type == FinanceTransactionType.transfer ? _toAccountId : null,
        categoryId: _type == FinanceTransactionType.transfer ? null : _categoryId,
        date: _date,
        note: _noteController.text.trim().isEmpty ? null : _noteController.text.trim(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.existing == null ? '新增交易' : '編輯交易'),
      content: SizedBox(
        width: 360,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (widget.readReceipt != null) ...[
                OutlinedButton.icon(
                  onPressed: _readingReceipt ? null : _fromReceipt,
                  icon: _readingReceipt
                      ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
                      : const Icon(Icons.receipt_long_outlined),
                  label: Text(_readingReceipt ? '讀收據中…' : '拍收據／發票自動填'),
                ),
                if (_receiptMessage != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(
                      _receiptMessage!,
                      style: TextStyle(
                        fontSize: 13,
                        color: _receiptFailed
                            ? Theme.of(context).colorScheme.error
                            : Theme.of(context).colorScheme.primary,
                      ),
                    ),
                  ),
                const SizedBox(height: 12),
              ],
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
              TextField(
                controller: _amountController,
                autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(labelText: '金額', errorText: _amountError),
                onChanged: (_) {
                  if (_amountError != null) setState(() => _amountError = null);
                },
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
              InkWell(
                onTap: _pickDate,
                child: InputDecorator(
                  decoration: const InputDecoration(labelText: '日期'),
                  child: Text('${_date.year}/${_date.month}/${_date.day}'),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _noteController,
                decoration: const InputDecoration(labelText: '備註（選填）'),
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
