import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../state/ai_usage_provider.dart';
import 'ai_settings_dialog.dart';

/// 需要 AI 的頁面（算命、旅行、AI 問答）：還沒貼 Claude 金鑰就一進頁面先說，
/// 不要等表單填完按下去才說（2026-12-20 實測報告第 10 項）。有金鑰、還在查、查失敗都不顯示。
class AiKeyNotice extends ConsumerWidget {
  const AiKeyNotice({super.key, this.padding = EdgeInsets.zero});

  final EdgeInsetsGeometry padding;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final hasKey = ref.watch(hasClaudeApiKeyProvider).value;
    if (hasKey != false) return const SizedBox.shrink();
    final scheme = Theme.of(context).colorScheme;
    return Padding(
      padding: padding,
      child: Card(
        color: scheme.tertiaryContainer,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Row(
            children: [
              Icon(Icons.key_outlined, color: scheme.onTertiaryContainer),
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  '這個功能要用 AI，你還沒設定 Claude 金鑰，設定好才能用。',
                  style: TextStyle(color: scheme.onTertiaryContainer),
                ),
              ),
              const SizedBox(width: 8),
              FilledButton.tonal(
                onPressed: () async {
                  await showDialog<void>(
                    context: context,
                    builder: (_) => const AiSettingsDialog(),
                  );
                  ref.invalidate(hasClaudeApiKeyProvider);
                },
                child: const Text('去設定'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
