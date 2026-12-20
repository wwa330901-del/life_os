import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'app_harness.dart';
import 'fake_backend.dart';

const _base = '/spaces/sp1/finance';

/// 定期交易先確認再記帳（2026-12-20）：上方「待確認」卡片按「已扣款」才記帳。
void main() {
  Future<FakeBackend> openRecurring(WidgetTester tester, List<Map<String, dynamic>> pending) async {
    final backend = loggedInBackend()
      ..on('GET $_base/accounts', [
        {'id': 'a1', 'name': '台新', 'type': 'BANK', 'initialBalance': 50000, 'balance': 50000, 'sortOrder': 0},
      ])
      ..on('GET $_base/categories', [
        {'id': 'c1', 'name': '房租', 'kind': 'EXPENSE', 'sortOrder': 0, 'parentId': null},
      ])
      ..on('GET $_base/recurring-transactions', [
        {
          'id': 'r1',
          'type': 'EXPENSE',
          'amount': 15000,
          'accountId': 'a1',
          'toAccountId': null,
          'categoryId': 'c1',
          'dayOfMonth': 5,
          'holidayAdjustment': 'NONE',
          'active': true,
          'note': '房租',
          'firedThisMonth': true,
          'thisMonthDate': '2026-12-05',
          'nextDate': '2027-01-05',
          'requireConfirm': true,
          'pendingConfirm': pending.isNotEmpty,
        },
      ])
      ..onCall('GET $_base/recurring-transactions/pending', (_) => pending)
      ..onCall('POST $_base/recurring-transactions/pending/p1/confirm', (_) {
        pending.clear();
        return {'outcome': 'recorded', 'message': '✅ 確認扣款，已記帳'};
      })
      ..onCall('POST $_base/recurring-transactions/pending/p1/skip', (_) {
        pending.clear();
        return {'message': '好，這期不記'};
      });
    await pumpApp(tester, backend, token: 't1');
    await tester.tap(find.text('記帳'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('記錄'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('每月固定的'));
    await tester.pumpAndSettle();
    return backend;
  }

  final pendingRent = {
    'id': 'p1',
    'recurringId': 'r1',
    'label': '房租',
    'type': 'EXPENSE',
    'amount': 15000,
    'accountName': '台新',
    'toAccountName': null,
    'dueDate': '2026-12-05',
  };

  testWidgets('按「已扣款」→ 記帳，卡片消失', (tester) async {
    final backend = await openRecurring(tester, [Map.of(pendingRent)]);
    expect(find.textContaining('待確認：房租'), findsOneWidget);
    expect(find.textContaining('這期還沒確認'), findsOneWidget);

    await tester.tap(find.widgetWithText(FilledButton, '已扣款'));
    await tester.pumpAndSettle();
    expect(backend.sent('POST $_base/recurring-transactions/pending/p1/confirm').single.containsKey('amount'), isFalse);
    expect(find.text('✅ 確認扣款，已記帳'), findsOneWidget);
    expect(find.textContaining('待確認：房租'), findsNothing);
  });

  testWidgets('金額不一樣 → 輸入實際金額再記', (tester) async {
    final backend = await openRecurring(tester, [Map.of(pendingRent)]);
    await tester.tap(find.widgetWithText(OutlinedButton, '金額不一樣'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, '15,500');
    await tester.tap(find.widgetWithText(FilledButton, '記帳'));
    await tester.pumpAndSettle();
    expect(backend.sent('POST $_base/recurring-transactions/pending/p1/confirm').single['amount'], 15500);
  });

  testWidgets('這期沒有 → 不記', (tester) async {
    final backend = await openRecurring(tester, [Map.of(pendingRent)]);
    await tester.tap(find.widgetWithText(TextButton, '這期沒有'));
    await tester.pumpAndSettle();
    expect(backend.sent('POST $_base/recurring-transactions/pending/p1/skip'), hasLength(1));
    expect(backend.sent('POST $_base/recurring-transactions/pending/p1/confirm'), isEmpty);
  });
}
