import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import '../../core/api/me_repository.dart';
import '../../core/api/screen_cache.dart';
import '../../core/errors/api_exception.dart';
import '../../core/i18n/app_lang.dart';
import '../../core/theme/app_theme.dart';
import '../../shared/widgets.dart';

const feedbackMinLength = 10;
const feedbackMaxLength = 4000;

final myFeedbackProvider = FutureProvider.autoDispose((ref) {
  ref.cacheFor(screenCacheTtl);
  return ref.read(meRepositoryProvider).myFeedback();
});

final feedbackThreadProvider = FutureProvider.autoDispose
    .family<Map<String, dynamic>, String>((ref, id) {
      return ref.read(meRepositoryProvider).feedback(id);
    });

/// HR replies not opened yet — badge on the profile menu row.
final feedbackUnreadProvider = FutureProvider.autoDispose((ref) async {
  ref.cacheFor(screenCacheTtl);
  final r = await ref.read(meRepositoryProvider).feedbackUnread();
  return (r['unread'] as num?)?.toInt() ?? 0;
});

const _types = ['suggestion', 'complaint', 'question', 'gratitude'];

String feedbackTypeLabel(String type) => switch (type) {
  'suggestion' => trText('Taklif'),
  'complaint' => trText('Shikoyat'),
  'question' => trText('Savol'),
  'gratitude' => trText('Minnatdorchilik'),
  _ => type,
};

IconData feedbackTypeIcon(String type) => switch (type) {
  'suggestion' => Icons.lightbulb_outline_rounded,
  'complaint' => Icons.report_gmailerrorred_rounded,
  'question' => Icons.help_outline_rounded,
  'gratitude' => Icons.favorite_border_rounded,
  _ => Icons.chat_bubble_outline_rounded,
};

Color feedbackTypeColor(String type) => switch (type) {
  'suggestion' => const Color(0xFF3B82F6),
  'complaint' => AppColors.danger,
  'question' => const Color(0xFF8E6BD8),
  'gratitude' => AppColors.success,
  _ => AppColors.accent,
};

(String, Color) feedbackStatusStyle(String status) => switch (status) {
  'new' => (trText('Yuborildi'), AppColors.accent),
  'in_progress' => (trText('Ko‘rib chiqilmoqda'), AppColors.warn),
  'resolved' => (trText('Hal qilindi'), AppColors.success),
  'rejected' => (trText('Rad etildi'), AppColors.inkMuted),
  _ => (status, AppColors.inkMuted),
};

bool _closed(String status) => status == 'resolved' || status == 'rejected';

final _fmt = DateFormat('dd.MM.yyyy HH:mm');

String _when(dynamic iso) {
  final d = DateTime.tryParse('${iso ?? ''}')?.toLocal();
  return d == null ? '' : _fmt.format(d);
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.status});

  final String status;

  @override
  Widget build(BuildContext context) {
    LangScope.of(context);
    final (label, color) = feedbackStatusStyle(status);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: color,
          fontWeight: FontWeight.w800,
          fontSize: 12,
        ),
      ),
    );
  }
}

class _TypeBadge extends StatelessWidget {
  const _TypeBadge({required this.type, this.size = 42});

  final String type;
  final double size;

  @override
  Widget build(BuildContext context) {
    final color = feedbackTypeColor(type);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(size * 0.31),
      ),
      child: Icon(feedbackTypeIcon(type), color: color, size: size * 0.55),
    );
  }
}

// ─── List ────────────────────────────────────────────────────────────────

class FeedbackListScreen extends ConsumerWidget {
  const FeedbackListScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(myFeedbackProvider);
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBackBar(
        title: context.t('Taklif va shikoyatlar'),
        centerTitle: true,
      ),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: AppColors.accent,
        foregroundColor: Colors.white,
        icon: const Icon(Icons.edit_outlined),
        label: Text(
          context.t('Yangi murojaat'),
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
        onPressed: () async {
          final id = await context.push<String>('/feedback/new');
          ref.invalidate(myFeedbackProvider);
          if (id != null && context.mounted) context.push('/feedback/$id');
        },
      ),
      body: RefreshIndicator(
        color: AppColors.accent,
        onRefresh: () async {
          ref.invalidate(myFeedbackProvider);
          await ref.read(myFeedbackProvider.future);
        },
        child: async.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(
            children: [
              const SizedBox(height: 120),
              EmptyState(message: e is ApiException ? e.message : '$e'),
            ],
          ),
          data: (items) => ListView(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
            children: [
              const _IntroCard(),
              const SizedBox(height: 14),
              if (items.isEmpty)
                EmptyState(
                  message: context.t('Hali murojaat yubormagansiz'),
                  icon: Icons.forum_outlined,
                )
              else
                for (final f in items.cast<Map>())
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _FeedbackTile(
                      row: f,
                      onTap: () async {
                        await context.push('/feedback/${f['id']}');
                        ref.invalidate(myFeedbackProvider);
                        ref.invalidate(feedbackUnreadProvider);
                      },
                    ),
                  ),
            ],
          ),
        ),
      ),
    );
  }
}

class _IntroCard extends StatelessWidget {
  const _IntroCard();

  @override
  Widget build(BuildContext context) {
    return SectionCard(
      color: const Color(0xFFEFF5FF),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.forum_outlined, color: AppColors.accent),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              context.t(
                'Taklif, shikoyat yoki savolingizni HR bo‘limiga yozing. Javob shu yerda va Telegram’da keladi. Xohlasangiz, ismingizni yashirib (anonim) yuborishingiz mumkin.',
              ),
              style: const TextStyle(height: 1.35, fontSize: 13.5),
            ),
          ),
        ],
      ),
    );
  }
}

class _FeedbackTile extends StatelessWidget {
  const _FeedbackTile({required this.row, required this.onTap});

  final Map row;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final type = '${row['type']}';
    final subject = row['subject']?.toString() ?? '';
    final lastReply = row['lastReply']?.toString() ?? '';
    final unread = row['unread'] == true;
    final replies = (row['replies'] as num?)?.toInt() ?? 0;
    return SectionCard(
      child: InkWell(
        onTap: onTap,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _TypeBadge(type: type),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '№${row['number']} · ${subject.isNotEmpty ? subject : feedbackTypeLabel(type)}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontWeight: unread
                                ? FontWeight.w900
                                : FontWeight.w700,
                            fontSize: 15,
                          ),
                        ),
                      ),
                      if (unread)
                        Container(
                          width: 9,
                          height: 9,
                          margin: const EdgeInsets.only(left: 6),
                          decoration: const BoxDecoration(
                            color: AppColors.accent,
                            shape: BoxShape.circle,
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 3),
                  Text(
                    lastReply.isNotEmpty
                        ? '${context.t('HR')}: $lastReply'
                        : row['body']?.toString() ?? '',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: unread ? AppColors.ink : AppColors.inkMuted,
                      fontSize: 13,
                      height: 1.3,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      _StatusPill(status: '${row['status']}'),
                      if (row['anonymous'] == true) ...[
                        const SizedBox(width: 6),
                        const Icon(
                          Icons.visibility_off_outlined,
                          size: 15,
                          color: AppColors.inkFaint,
                        ),
                      ],
                      const Spacer(),
                      if (replies > 0) ...[
                        const Icon(
                          Icons.chat_bubble_outline_rounded,
                          size: 14,
                          color: AppColors.inkFaint,
                        ),
                        const SizedBox(width: 3),
                        Text(
                          '$replies',
                          style: const TextStyle(
                            color: AppColors.inkFaint,
                            fontSize: 12,
                          ),
                        ),
                        const SizedBox(width: 8),
                      ],
                      Text(
                        _when(row['lastMessageAt']),
                        style: const TextStyle(
                          color: AppColors.inkFaint,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ─── Create ──────────────────────────────────────────────────────────────

class FeedbackCreateScreen extends ConsumerStatefulWidget {
  const FeedbackCreateScreen({super.key});

  @override
  ConsumerState<FeedbackCreateScreen> createState() =>
      _FeedbackCreateScreenState();
}

class _FeedbackCreateScreenState extends ConsumerState<FeedbackCreateScreen> {
  final _subject = TextEditingController();
  final _body = TextEditingController();
  String _type = 'suggestion';
  bool _anonymous = false;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _body.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _subject.dispose();
    _body.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final body = _body.text.trim();
    if (body.length < feedbackMinLength) {
      setState(
        () => _error = context.t(
          'Batafsilroq yozing — kamida {0} ta belgi',
          [feedbackMinLength],
        ),
      );
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await ref
          .read(meRepositoryProvider)
          .createFeedback(
            type: _type,
            body: body,
            subject: _subject.text,
            anonymous: _anonymous,
          );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            context.t('Murojaat №{0} yuborildi', [res['number'] ?? '']),
          ),
        ),
      );
      context.pop(res['id']?.toString());
    } catch (e) {
      if (mounted) {
        setState(() => _error = e is ApiException ? e.message : '$e');
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final length = _body.text.trim().length;
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBackBar(title: context.t('Yangi murojaat'), centerTitle: true),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          SectionCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  context.t('Murojaat turi'),
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    for (final t in _types)
                      ChoiceChip(
                        selected: _type == t,
                        onSelected: (_) => setState(() => _type = t),
                        avatar: Icon(
                          feedbackTypeIcon(t),
                          size: 18,
                          color: _type == t
                              ? Colors.white
                              : feedbackTypeColor(t),
                        ),
                        label: Text(feedbackTypeLabel(t)),
                        showCheckmark: false,
                        selectedColor: feedbackTypeColor(t),
                        labelStyle: TextStyle(
                          color: _type == t ? Colors.white : AppColors.ink,
                          fontWeight: FontWeight.w700,
                        ),
                        side: BorderSide(
                          color: _type == t
                              ? feedbackTypeColor(t)
                              : AppColors.line,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 16),
                Text(
                  context.t('Mavzu'),
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _subject,
                  maxLength: 200,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: context.t(
                      'Qisqacha (ixtiyoriy), masalan: Oshxona',
                    ),
                    counterText: '',
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  context.t('Matn'),
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _body,
                  minLines: 5,
                  maxLines: 10,
                  maxLength: feedbackMaxLength,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: context.t(
                      'Nima bo‘ldi, qayerda va nimani o‘zgartirish kerak — batafsil yozing',
                    ),
                    counterText: '$length / $feedbackMaxLength',
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          SectionCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  value: _anonymous,
                  activeTrackColor: AppColors.accent,
                  onChanged: (v) => setState(() => _anonymous = v),
                  title: Text(
                    context.t('Anonim yuborish'),
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    context.t(
                      'HR ismingizni ko‘rmaydi. Javob baribir sizga keladi.',
                    ),
                    style: const TextStyle(fontSize: 12.5),
                  ),
                ),
                if (_anonymous)
                  Container(
                    margin: const EdgeInsets.only(top: 4),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.bgSoft,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      context.t(
                        'Matnda ism, tabel raqami yoki sizni aniq ko‘rsatadigan tafsilotlarni yozmang.',
                      ),
                      style: const TextStyle(
                        fontSize: 12.5,
                        color: AppColors.inkMuted,
                        height: 1.35,
                      ),
                    ),
                  ),
              ],
            ),
          ),
          if (_error != null) ...[
            const SizedBox(height: 10),
            Text(_error!, style: const TextStyle(color: AppColors.danger)),
          ],
          const SizedBox(height: 16),
          PrimaryButton(
            label: context.t('Yuborish'),
            busy: _busy,
            onPressed: _submit,
          ),
          const SizedBox(height: 10),
          Text(
            context.t('HR odatda 2 ish kuni ichida javob beradi.'),
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppColors.inkFaint, fontSize: 12),
          ),
        ],
      ),
    );
  }
}

// ─── Thread ──────────────────────────────────────────────────────────────

class FeedbackThreadScreen extends ConsumerStatefulWidget {
  const FeedbackThreadScreen({super.key, required this.id});

  final String id;

  @override
  ConsumerState<FeedbackThreadScreen> createState() =>
      _FeedbackThreadScreenState();
}

class _FeedbackThreadScreenState extends ConsumerState<FeedbackThreadScreen> {
  final _reply = TextEditingController();
  final _scroll = ScrollController();
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _reply.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _reply.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _toBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.jumpTo(_scroll.position.maxScrollExtent);
      }
    });
  }

  void _snack(Object e) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(e is ApiException ? e.message : '$e')),
    );
  }

  Future<void> _send() async {
    final body = _reply.text.trim();
    if (body.isEmpty) return;
    setState(() => _busy = true);
    try {
      await ref.read(meRepositoryProvider).replyFeedback(widget.id, body);
      _reply.clear();
      ref.invalidate(feedbackThreadProvider(widget.id));
      ref.invalidate(myFeedbackProvider);
    } catch (e) {
      _snack(e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _rate(int rating) async {
    try {
      await ref.read(meRepositoryProvider).rateFeedback(widget.id, rating);
      ref.invalidate(feedbackThreadProvider(widget.id));
      ref.invalidate(myFeedbackProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.t('Rahmat! Bahoyingiz qabul qilindi'))),
        );
      }
    } catch (e) {
      _snack(e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(feedbackThreadProvider(widget.id));
    ref.listen(feedbackThreadProvider(widget.id), (_, next) {
      if (next.hasValue) {
        _toBottom();
        ref.invalidate(feedbackUnreadProvider);
      }
    });
    return Scaffold(
      backgroundColor: Colors.transparent,
      appBar: AppBackBar(
        title: async.valueOrNull == null
            ? context.t('Murojaat')
            : context.t('Murojaat №{0}', [async.value!['number']]),
        centerTitle: true,
      ),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => EmptyState(message: e is ApiException ? e.message : '$e'),
        data: (f) {
          final status = '${f['status']}';
          final messages = ((f['messages'] as List?) ?? []).cast<Map>();
          return Column(
            children: [
              Expanded(
                child: RefreshIndicator(
                  color: AppColors.accent,
                  onRefresh: () async {
                    ref.invalidate(feedbackThreadProvider(widget.id));
                    await ref.read(feedbackThreadProvider(widget.id).future);
                  },
                  child: ListView(
                    controller: _scroll,
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                    children: [
                      _ThreadHeader(f: f),
                      const SizedBox(height: 14),
                      _Bubble(
                        mine: true,
                        body: '${f['body'] ?? ''}',
                        meta: _when(f['createdAt']),
                      ),
                      for (final m in messages)
                        if (m['side'] == 'system')
                          _SystemLine(
                            text:
                                '${context.t('${m['body']}')} · ${_when(m['createdAt'])}',
                          )
                        else
                          _Bubble(
                            mine: m['side'] == 'author',
                            body: '${m['body'] ?? ''}',
                            meta: [
                              if (m['side'] == 'staff')
                                m['authorName']?.toString() ?? 'HR',
                              _when(m['createdAt']),
                              if (m['channel'] == 'telegram') 'Telegram',
                            ].join(' · '),
                          ),
                      if (messages.every((m) => m['side'] != 'staff') &&
                          !_closed(status))
                        Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Text(
                            context.t(
                              'Murojaatingiz HR’ga yetkazildi. Javob kelganda bildirishnoma olasiz.',
                            ),
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              color: AppColors.inkFaint,
                              fontSize: 12.5,
                            ),
                          ),
                        ),
                      if (f['canRate'] == true) ...[
                        const SizedBox(height: 14),
                        _RateCard(onRate: _rate),
                      ],
                    ],
                  ),
                ),
              ),
              _Composer(
                controller: _reply,
                busy: _busy,
                hint: _closed(status)
                    ? context.t('Yozsangiz, murojaat qayta ochiladi')
                    : context.t('Xabar yozing…'),
                onSend: _send,
              ),
            ],
          );
        },
      ),
    );
  }
}

class _ThreadHeader extends StatelessWidget {
  const _ThreadHeader({required this.f});

  final Map f;

  @override
  Widget build(BuildContext context) {
    final type = '${f['type']}';
    final subject = f['subject']?.toString() ?? '';
    final rating = (f['rating'] as num?)?.toInt();
    return SectionCard(
      child: Row(
        children: [
          _TypeBadge(type: type, size: 46),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  subject.isNotEmpty ? subject : feedbackTypeLabel(type),
                  style: const TextStyle(
                    fontWeight: FontWeight.w800,
                    fontSize: 16,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  [
                    feedbackTypeLabel(type),
                    if (f['anonymous'] == true) context.t('anonim'),
                  ].join(' · '),
                  style: const TextStyle(
                    color: AppColors.inkMuted,
                    fontSize: 12.5,
                  ),
                ),
                const SizedBox(height: 6),
                Row(
                  children: [
                    _StatusPill(status: '${f['status']}'),
                    if (rating != null) ...[
                      const SizedBox(width: 8),
                      Text(
                        '★' * rating + '☆' * (5 - rating),
                        style: const TextStyle(color: Color(0xFFF59F00)),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.mine, required this.body, required this.meta});

  final bool mine;
  final String body;
  final String meta;

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: mine ? Alignment.centerRight : Alignment.centerLeft,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.8,
        ),
        child: Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
          decoration: BoxDecoration(
            color: mine ? AppColors.accent : AppColors.card,
            border: mine ? null : Border.all(color: AppColors.line),
            borderRadius: BorderRadius.only(
              topLeft: const Radius.circular(16),
              topRight: const Radius.circular(16),
              bottomLeft: Radius.circular(mine ? 16 : 4),
              bottomRight: Radius.circular(mine ? 4 : 16),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              SelectableText(
                body,
                style: TextStyle(
                  color: mine ? Colors.white : AppColors.ink,
                  fontSize: 14.5,
                  height: 1.35,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                meta,
                style: TextStyle(
                  color: mine
                      ? Colors.white.withValues(alpha: 0.8)
                      : AppColors.inkFaint,
                  fontSize: 11,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SystemLine extends StatelessWidget {
  const _SystemLine({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Center(
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.75),
            borderRadius: BorderRadius.circular(12),
          ),
          child: Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppColors.inkMuted, fontSize: 12),
          ),
        ),
      ),
    );
  }
}

class _RateCard extends StatelessWidget {
  const _RateCard({required this.onRate});

  final ValueChanged<int> onRate;

  @override
  Widget build(BuildContext context) {
    return SectionCard(
      color: const Color(0xFFFFF8E6),
      child: Column(
        children: [
          Text(
            context.t('Murojaatingiz qanday ko‘rib chiqildi?'),
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              for (var i = 1; i <= 5; i++)
                IconButton(
                  onPressed: () => onRate(i),
                  icon: const Icon(
                    Icons.star_rounded,
                    color: Color(0xFFF59F00),
                    size: 34,
                  ),
                  tooltip: '$i',
                ),
            ],
          ),
        ],
      ),
    );
  }
}

class _Composer extends StatelessWidget {
  const _Composer({
    required this.controller,
    required this.busy,
    required this.hint,
    required this.onSend,
  });

  final TextEditingController controller;
  final bool busy;
  final String hint;
  final VoidCallback onSend;

  @override
  Widget build(BuildContext context) {
    final canSend = controller.text.trim().isNotEmpty && !busy;
    return Material(
      color: AppColors.card,
      elevation: 6,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: TextField(
                  controller: controller,
                  minLines: 1,
                  maxLines: 5,
                  maxLength: feedbackMaxLength,
                  textCapitalization: TextCapitalization.sentences,
                  decoration: InputDecoration(
                    hintText: hint,
                    counterText: '',
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              IconButton.filled(
                style: IconButton.styleFrom(
                  backgroundColor: AppColors.accent,
                  disabledBackgroundColor: AppColors.line,
                ),
                onPressed: canSend ? onSend : null,
                icon: busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.send_rounded, color: Colors.white),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
