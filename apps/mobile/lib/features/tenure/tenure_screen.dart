import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/api/me_repository.dart';
import '../../core/api/screen_cache.dart';
import '../../core/errors/api_exception.dart';
import '../../core/i18n/app_lang.dart';
import '../../core/theme/app_theme.dart';
import '../../shared/widgets.dart';

final myTenureProvider = FutureProvider.autoDispose((ref) {
  ref.cacheFor(screenCacheTtl);
  return ref.read(meRepositoryProvider).myTenure();
});

Color _hex(Object? v, [Color fallback = AppColors.accent]) {
  final s = '${v ?? ''}'.replaceFirst('#', '');
  final n = int.tryParse(s, radix: 16);
  return n == null || s.length != 6 ? fallback : Color(0xFF000000 | n);
}

int _int(Object? v) => (v as num?)?.toInt() ?? 0;

String _dmy(Object? iso) {
  final s = '${iso ?? ''}';
  if (s.length < 10) return '—';
  final p = s.substring(0, 10).split('-');
  return '${p[2]}.${p[1]}.${p[0]}';
}

String _ruPlural(int n, String one, String few, String many) {
  final a = n % 100;
  final b = n % 10;
  if (a > 10 && a < 20) return many;
  if (b == 1) return one;
  if (b >= 2 && b <= 4) return few;
  return many;
}

/// "3 yil 1 oy 9 kun" / "3 года 1 мес. 9 дн.".
String tenureDurationLabel(BuildContext context, Map duration) {
  final ru = LangScope.of(context) == AppLang.ru;
  final y = _int(duration['years']);
  final m = _int(duration['months']);
  final d = _int(duration['days']);
  final parts = <String>[
    if (y > 0) ru ? '$y ${_ruPlural(y, 'год', 'года', 'лет')}' : '$y yil',
    if (m > 0) ru ? '$m мес.' : '$m oy',
    if (d > 0 || (y == 0 && m == 0)) ru ? '$d дн.' : '$d kun',
  ];
  return parts.join(' ');
}

String _daysLabel(BuildContext context, int n) =>
    LangScope.of(context) == AppLang.ru ? '$n ${_ruPlural(n, 'день', 'дня', 'дней')}' : '$n kun';

class _ProgressBar extends StatelessWidget {
  const _ProgressBar({required this.value, required this.color, this.track});

  final double value;
  final Color color;
  final Color? track;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(6),
      child: LinearProgressIndicator(
        value: value.clamp(0, 1),
        minHeight: 7,
        color: color,
        backgroundColor: track ?? color.withValues(alpha: 0.15),
      ),
    );
  }
}

// ─── Profile card ────────────────────────────────────────────────────────

/// Shown on the profile; hidden until the hire date is known.
class TenureCard extends ConsumerWidget {
  const TenureCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(myTenureProvider).valueOrNull;
    final stage = data?['stage'] as Map?;
    if (data == null || data['hiredAt'] == null || stage == null) {
      return const SizedBox.shrink();
    }
    final color = _hex(stage['color']);
    final next = data['next'] as Map?;
    final progress = _int(data['stageProgress']) / 100;

    return Padding(
      padding: const EdgeInsets.only(top: 14),
      child: Material(
        color: AppColors.card,
        borderRadius: BorderRadius.circular(20),
        child: InkWell(
          borderRadius: BorderRadius.circular(20),
          onTap: () => context.push('/tenure'),
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: color.withValues(alpha: 0.45), width: 1.5),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Container(
                      width: 52,
                      height: 52,
                      decoration: BoxDecoration(
                        color: color.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(16),
                      ),
                      child: Icon(Icons.hourglass_bottom_rounded, color: color, size: 28),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            context.t('Kompaniyadagi stajim'),
                            style: const TextStyle(color: AppColors.inkMuted, fontSize: 13, fontWeight: FontWeight.w600),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            tenureDurationLabel(context, data['duration'] as Map? ?? const {}),
                            style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800),
                          ),
                        ],
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                      decoration: BoxDecoration(
                        color: color.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        context.t('${stage['title']}'),
                        style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 12),
                      ),
                    ),
                  ],
                ),
                if (next != null) ...[
                  const SizedBox(height: 12),
                  _ProgressBar(value: progress, color: color),
                  const SizedBox(height: 6),
                  Text(
                    context.t('Keyingi bosqich: {0} — {1}dan so‘ng', [
                      context.t('${next['title']}'),
                      _daysLabel(context, _int(next['daysLeft'])),
                    ]),
                    style: const TextStyle(color: AppColors.inkMuted, fontSize: 13),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ─── Screen ──────────────────────────────────────────────────────────────

class TenureScreen extends ConsumerWidget {
  const TenureScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(myTenureProvider);
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBackBar(title: context.t('Kompaniyadagi stajim'), centerTitle: true),
      body: RefreshIndicator(
        color: AppColors.accent,
        onRefresh: () async {
          ref.invalidate(myTenureProvider);
          await ref.read(myTenureProvider.future);
        },
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(
            children: [
              const SizedBox(height: 120),
              EmptyState(message: e is ApiException ? e.message : '$e'),
            ],
          ),
          data: (data) {
            if (data['hiredAt'] == null || data['stage'] == null) {
              return ListView(
                children: [
                  const SizedBox(height: 120),
                  EmptyState(
                    icon: Icons.hourglass_empty_rounded,
                    message: context.t('Ishga qabul qilingan sanangiz ko‘rsatilmagan. HR bo‘limiga murojaat qiling.'),
                  ),
                ],
              );
            }
            return ListView(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
              children: [
                _Hero(data: data),
                const SizedBox(height: 14),
                _Anniversary(data: data['nextAnniversary'] as Map? ?? const {}),
                const SizedBox(height: 14),
                SectionCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        context.t('Kompaniyadagi yo‘lingiz'),
                        style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 14),
                      for (final (i, p) in (data['timeline'] as List? ?? const []).cast<Map>().indexed)
                        _TimelineRow(point: p, last: i == (data['timeline'] as List).length - 1),
                    ],
                  ),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _Hero extends StatelessWidget {
  const _Hero({required this.data});

  final Map<String, dynamic> data;

  @override
  Widget build(BuildContext context) {
    final stage = data['stage'] as Map;
    final next = data['next'] as Map?;
    return Container(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 16),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [AppColors.headerTop, AppColors.headerBottom],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(24),
        boxShadow: [
          BoxShadow(
            color: AppColors.accent.withValues(alpha: 0.3),
            blurRadius: 20,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            context.t('Kompaniyadagi stajingiz'),
            style: TextStyle(color: Colors.white.withValues(alpha: 0.9), fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 4),
          Text(
            tenureDurationLabel(context, data['duration'] as Map? ?? const {}),
            style: const TextStyle(color: Colors.white, fontSize: 28, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 4),
          Text(
            context.t('Ishga kirgan sana: {0} · jami {1}', [_dmy(data['hiredAt']), _daysLabel(context, _int(data['totalDays']))]),
            style: TextStyle(color: Colors.white.withValues(alpha: 0.92), fontSize: 14, fontWeight: FontWeight.w600),
          ),
          const SizedBox(height: 14),
          Row(
            children: [
              const Icon(Icons.workspace_premium_rounded, color: Colors.white, size: 20),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  '${context.t('${stage['title']}')} · ${context.t('${stage['label']}')}',
                  style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 15),
                ),
              ),
            ],
          ),
          if (next != null) ...[
            const SizedBox(height: 10),
            _ProgressBar(
              value: _int(data['stageProgress']) / 100,
              color: Colors.white,
              track: Colors.white.withValues(alpha: 0.3),
            ),
            const SizedBox(height: 6),
            Text(
              context.t('Keyingi bosqich: {0} — {1} ({2}dan so‘ng)', [
                context.t('${next['title']}'),
                _dmy(next['date']),
                _daysLabel(context, _int(next['daysLeft'])),
              ]),
              style: TextStyle(color: Colors.white.withValues(alpha: 0.95), fontSize: 13, fontWeight: FontWeight.w600),
            ),
          ],
        ],
      ),
    );
  }
}

class _Anniversary extends StatelessWidget {
  const _Anniversary({required this.data});

  final Map data;

  @override
  Widget build(BuildContext context) {
    final years = _int(data['years']);
    final left = _int(data['daysLeft']);
    return SectionCard(
      color: const Color(0xFFFFF8E6),
      child: Row(
        children: [
          const Text('🎉', style: TextStyle(fontSize: 28)),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  context.t('{0} yillik yubiley', [
                    LangScope.of(context) == AppLang.ru ? '$years ${_ruPlural(years, 'год', 'года', 'лет')}' : years,
                  ]),
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 2),
                Text(
                  left == 0
                      ? context.t('Bugun! Tabriklaymiz!')
                      : context.t('{0} — {1} qoldi', [_dmy(data['date']), _daysLabel(context, left)]),
                  style: const TextStyle(color: AppColors.inkMuted, fontSize: 14),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _TimelineRow extends StatelessWidget {
  const _TimelineRow({required this.point, required this.last});

  final Map point;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final color = _hex(point['color']);
    final reached = point['reached'] == true;
    final current = point['current'] == true;
    final ends = point['endsAt'];
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 26,
            child: Column(
              children: [
                Container(
                  width: current ? 18 : 14,
                  height: current ? 18 : 14,
                  margin: EdgeInsets.only(top: current ? 1 : 3),
                  decoration: BoxDecoration(
                    color: reached ? color : AppColors.card,
                    shape: BoxShape.circle,
                    border: Border.all(color: reached ? color : AppColors.line, width: 2),
                    boxShadow: current
                        ? [BoxShadow(color: color.withValues(alpha: 0.35), blurRadius: 8, spreadRadius: 2)]
                        : null,
                  ),
                  child: reached && !current ? const Icon(Icons.check, size: 9, color: Colors.white) : null,
                ),
                if (!last)
                  Expanded(
                    child: Container(
                      width: 2,
                      margin: const EdgeInsets.symmetric(vertical: 3),
                      color: reached ? color.withValues(alpha: 0.6) : AppColors.line,
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(bottom: last ? 0 : 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    context.t('${point['title']}'),
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: current ? FontWeight.w800 : FontWeight.w700,
                      color: current ? color : (reached ? AppColors.ink : AppColors.inkMuted),
                    ),
                  ),
                  Text(
                    '${context.t('${point['label']}')} · ${_dmy(point['startsAt'])}${ends != null ? ' — ${_dmy(ends)}' : ''}',
                    style: const TextStyle(color: AppColors.inkMuted, fontSize: 12.5),
                  ),
                ],
              ),
            ),
          ),
          if (current)
            Padding(
              padding: const EdgeInsets.only(left: 6),
              child: Align(
                alignment: Alignment.topRight,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                  decoration: BoxDecoration(
                    color: color.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    context.t('Hozir'),
                    style: TextStyle(color: color, fontWeight: FontWeight.w800, fontSize: 11.5),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
