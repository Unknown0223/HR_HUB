import { Injectable, Logger } from '@nestjs/common';
import { Prisma, VacancyStatus, type RecruitmentBotSession } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TelegramBotClient, escapeHtml, type InlineButton } from '../telegram/telegram-bot.client';
import {
  isValidPhone,
  normalizePhone,
  normalizeQuestions,
  yesNoOptions,
  type CandidateAnswer,
  type RecruitQuestion,
} from './recruitment.constants';
import { RecruitmentService } from './recruitment.service';

export const RECRUIT_START_PREFIXES = ['job_', 'vac_'] as const;
export const RECRUIT_CALLBACK_PREFIX = 'rc:';

const SESSION_TTL_MS = 24 * 3600 * 1000;

export type RecruitTgFrom = { id: number; username?: string };
export type RecruitTgMessage = {
  text?: string;
  chat: { id: number; type?: string };
  from?: RecruitTgFrom;
  contact?: { phone_number?: string; user_id?: number };
};
export type RecruitTgCallback = {
  id: string;
  from: RecruitTgFrom;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
};

type Markup =
  | { inline_keyboard: InlineButton[][] }
  | { keyboard: { text: string; request_contact?: boolean }[][]; resize_keyboard: true; one_time_keyboard: true }
  | { remove_keyboard: true };

function salaryLine(from: number | null, to: number | null) {
  const f = (n: number) => n.toLocaleString('ru-RU');
  if (from != null && to != null) return `${f(from)} – ${f(to)} so‘m`;
  if (from != null) return `${f(from)} so‘mdan`;
  if (to != null) return `${f(to)} so‘mgacha`;
  return null;
}

/** Candidate questionnaire inside the Telegram bot (deep links `job_<career>` / `vac_<vacancy>`). */
@Injectable()
export class RecruitmentBotService {
  private readonly logger = new Logger(RecruitmentBotService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly bot: TelegramBotClient,
    private readonly recruitment: RecruitmentService,
  ) {}

  isRecruitStart(code?: string) {
    return Boolean(code && RECRUIT_START_PREFIXES.some((p) => code.startsWith(p)));
  }

  private async send(chatId: string, text: string, tenantId: string, markup?: Markup) {
    const cfg = await this.bot.resolveConfig(tenantId);
    if (!cfg.botToken) return;
    await this.bot.call(cfg.botToken, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...(markup ? { reply_markup: markup } : {}),
    });
  }

  private async session(telegramUserId: string) {
    const s = await this.prisma.recruitmentBotSession.findUnique({ where: { telegramUserId } });
    if (!s) return null;
    if (Date.now() - s.updatedAt.getTime() > SESSION_TTL_MS) {
      await this.prisma.recruitmentBotSession.delete({ where: { telegramUserId } }).catch(() => undefined);
      return null;
    }
    return s;
  }

  private save(telegramUserId: string, data: Prisma.RecruitmentBotSessionUncheckedUpdateInput) {
    return this.prisma.recruitmentBotSession.update({ where: { telegramUserId }, data });
  }

  private async openVacancy(tenantId: string, vacancyId: string | null) {
    if (!vacancyId) return null;
    return this.prisma.vacancy.findFirst({
      where: { id: vacancyId, tenantId, status: VacancyStatus.open },
      include: { division: { select: { name: true } } },
    });
  }

  async start(code: string, msg: RecruitTgMessage) {
    const chatId = String(msg.chat.id);
    const fromId = String(msg.from?.id ?? msg.chat.id);
    const ref = await this.recruitment.resolvePublicToken(code.slice(4));
    if (!ref) {
      await this.bot.sendMessage(chatId, 'Havola eskirgan yoki noto‘g‘ri. HR’dan yangi havola so‘rang.');
      return;
    }
    if (msg.chat.type && msg.chat.type !== 'private') {
      await this.bot.sendMessage(chatId, 'Anketani faqat bot bilan shaxsiy chatda to‘ldirish mumkin.', {
        tenantId: ref.tenantId,
      });
      return;
    }
    const base = {
      tenantId: ref.tenantId,
      chatId,
      username: msg.from?.username ?? null,
      fullName: null,
      phone: null,
      answers: Prisma.JsonNull,
    };
    const vacancy = await this.openVacancy(ref.tenantId, ref.vacancyId);
    if (vacancy) {
      await this.prisma.recruitmentBotSession.upsert({
        where: { telegramUserId: fromId },
        create: { telegramUserId: fromId, ...base, vacancyId: vacancy.id, step: 'name' },
        update: { ...base, vacancyId: vacancy.id, step: 'name' },
      });
      await this.sendVacancyIntro(chatId, ref.tenantId, vacancy.id);
      return;
    }
    await this.prisma.recruitmentBotSession.upsert({
      where: { telegramUserId: fromId },
      create: { telegramUserId: fromId, ...base, vacancyId: null, step: 'pick' },
      update: { ...base, vacancyId: null, step: 'pick' },
    });
    if (ref.vacancyId) {
      await this.send(chatId, 'Bu vakansiya yopilgan. Quyidagi ochiq vakansiyalardan birini tanlang.', ref.tenantId);
    }
    await this.sendVacancyList(chatId, ref.tenantId);
  }

  private async sendVacancyList(chatId: string, tenantId: string) {
    const [tenant, vacancies] = await Promise.all([
      this.prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
      this.recruitment.publicVacancies(tenantId),
    ]);
    if (!vacancies.length) {
      await this.send(chatId, 'Hozircha ochiq vakansiyalar yo‘q. Keyinroq qayta urinib ko‘ring.', tenantId);
      return;
    }
    await this.send(
      chatId,
      `Assalomu alaykum! <b>${escapeHtml(tenant?.name ?? '')}</b> kompaniyasining ochiq vakansiyalari.\nO‘zingizga mosini tanlang:`,
      tenantId,
      {
        inline_keyboard: vacancies.slice(0, 40).map((v) => [
          { text: v.title.slice(0, 60), callback_data: `${RECRUIT_CALLBACK_PREFIX}v:${v.id}` },
        ]),
      },
    );
  }

  private async sendVacancyIntro(chatId: string, tenantId: string, vacancyId: string) {
    const v = (await this.recruitment.publicVacancies(tenantId)).find((x) => x.id === vacancyId);
    if (!v) return;
    const lines = [
      `<b>${escapeHtml(v.title)}</b>`,
      v.division ? `Bo‘lim: ${escapeHtml(v.division)}` : '',
      salaryLine(v.salaryFrom, v.salaryTo) ? `Maosh: ${salaryLine(v.salaryFrom, v.salaryTo)}` : '',
      v.description ? `\n${escapeHtml(v.description)}` : '',
      v.requirements ? `\n<b>Talablar:</b>\n${escapeHtml(v.requirements)}` : '',
      '',
      `Anketa ${v.questions.length + 2} ta savoldan iborat. Bekor qilish: /cancel`,
      '',
      '<b>Familiya va ismingizni yozing</b> (masalan: Karimov Ali).',
    ].filter((l, i, arr) => l !== '' || (i > 0 && arr[i - 1] !== ''));
    await this.send(chatId, lines.join('\n'), tenantId);
  }

  async drop(telegramUserId: string) {
    await this.prisma.recruitmentBotSession.deleteMany({ where: { telegramUserId } });
  }

  async cancel(msg: RecruitTgMessage) {
    const fromId = String(msg.from?.id ?? msg.chat.id);
    const s = await this.session(fromId);
    if (!s) return false;
    await this.prisma.recruitmentBotSession.delete({ where: { telegramUserId: fromId } });
    await this.send(String(msg.chat.id), 'Anketa bekor qilindi.', s.tenantId, { remove_keyboard: true });
    return true;
  }

  async handleCallback(cb: RecruitTgCallback) {
    const fromId = String(cb.from.id);
    const data = (cb.data ?? '').slice(RECRUIT_CALLBACK_PREFIX.length);
    const s = await this.session(fromId);
    if (!s) {
      await this.bot.answerCallback(cb.id, 'Anketa muddati tugagan. Havolani qayta oching.');
      return;
    }
    await this.bot.answerCallback(cb.id, '✓', s.tenantId);
    const chatId = s.chatId;

    if (data.startsWith('v:')) {
      if (s.step !== 'pick') return;
      const vacancy = await this.openVacancy(s.tenantId, data.slice(2));
      if (!vacancy) {
        await this.send(chatId, 'Bu vakansiya yopilgan. Boshqasini tanlang.', s.tenantId);
        await this.sendVacancyList(chatId, s.tenantId);
        return;
      }
      await this.save(fromId, { vacancyId: vacancy.id, step: 'name' });
      await this.sendVacancyIntro(chatId, s.tenantId, vacancy.id);
      return;
    }
    if (data.startsWith('a:')) {
      const q = await this.currentQuestion(s);
      if (!q) return;
      const options = q.question.type === 'yesno' ? yesNoOptions() : q.question.options ?? [];
      const value = options[Number(data.slice(2))];
      if (value === undefined) return;
      await this.acceptAnswer(s, q.index, q.question, value);
      return;
    }
    if (data === 'skip') {
      const q = await this.currentQuestion(s);
      if (!q || q.question.required) return;
      await this.acceptAnswer(s, q.index, q.question, '');
      return;
    }
    if (data === 'ok' && s.step === 'confirm') {
      await this.submit(s);
      return;
    }
    if (data === 'redo' && s.step === 'confirm') {
      await this.save(fromId, { step: 'name', fullName: null, phone: null, answers: Prisma.JsonNull });
      await this.send(chatId, 'Qaytadan boshlaymiz. <b>Familiya va ismingizni yozing.</b>', s.tenantId);
    }
  }

  /** Returns true when the message belonged to an active questionnaire. */
  async handleMessage(msg: RecruitTgMessage) {
    const fromId = String(msg.from?.id ?? msg.chat.id);
    const s = await this.session(fromId);
    if (!s) return false;
    const chatId = String(msg.chat.id);
    const text = String(msg.text ?? '').trim();

    if (s.step === 'pick') {
      await this.send(chatId, 'Iltimos, yuqoridagi ro‘yxatdan vakansiyani tanlang.', s.tenantId);
      return true;
    }
    if (s.step === 'name') {
      const parts = text.split(/\s+/).filter(Boolean);
      if (parts.length < 2 || text.length > 120 || /\d/.test(text)) {
        await this.send(chatId, 'Familiya va ismingizni to‘liq yozing (masalan: Karimov Ali).', s.tenantId);
        return true;
      }
      await this.save(fromId, { fullName: parts.join(' '), step: 'phone' });
      await this.send(
        chatId,
        '<b>Telefon raqamingizni yuboring.</b> Pastdagi tugmani bosing yoki raqamni yozing (+998…).',
        s.tenantId,
        {
          keyboard: [[{ text: '📱 Raqamni yuborish', request_contact: true }]],
          resize_keyboard: true,
          one_time_keyboard: true,
        },
      );
      return true;
    }
    if (s.step === 'phone') {
      const raw = msg.contact?.phone_number || text;
      if (!raw || !isValidPhone(raw)) {
        await this.send(chatId, 'Telefon raqamini to‘g‘ri kiriting (masalan: +998901234567).', s.tenantId);
        return true;
      }
      const updated = await this.save(fromId, { phone: normalizePhone(raw), step: 'q:0' });
      await this.send(chatId, 'Rahmat!', s.tenantId, { remove_keyboard: true });
      await this.askNext(updated, 0);
      return true;
    }
    if (s.step.startsWith('q:')) {
      const q = await this.currentQuestion(s);
      if (!q) return true;
      const { question } = q;
      if (!text) {
        await this.send(chatId, 'Javobni matn ko‘rinishida yuboring.', s.tenantId);
        return true;
      }
      if (text === '-' && !question.required) {
        await this.acceptAnswer(s, q.index, question, '');
        return true;
      }
      const options = question.type === 'yesno' ? yesNoOptions() : question.type === 'choice' ? question.options ?? [] : null;
      if (options) {
        const hit = options.find((o) => o.toLowerCase() === text.toLowerCase());
        if (!hit) {
          await this.send(chatId, 'Iltimos, tugmalardan birini tanlang.', s.tenantId);
          return true;
        }
        await this.acceptAnswer(s, q.index, question, hit);
        return true;
      }
      if (question.type === 'number' && !/^\d+([.,]\d+)?$/.test(text)) {
        await this.send(chatId, 'Raqam bilan javob bering.', s.tenantId);
        return true;
      }
      await this.acceptAnswer(s, q.index, question, text.slice(0, 2000));
      return true;
    }
    if (s.step === 'confirm') {
      await this.send(chatId, 'Anketani yuborish uchun «Yuborish» tugmasini bosing.', s.tenantId);
      return true;
    }
    return false;
  }

  private async questions(s: RecruitmentBotSession): Promise<RecruitQuestion[]> {
    if (!s.vacancyId) return [];
    const v = await this.prisma.vacancy.findUnique({ where: { id: s.vacancyId }, select: { questions: true } });
    return normalizeQuestions(v?.questions);
  }

  private async currentQuestion(s: RecruitmentBotSession) {
    if (!s.step.startsWith('q:')) return null;
    const index = Number(s.step.slice(2));
    const question = (await this.questions(s))[index];
    return question ? { index, question } : null;
  }

  private async acceptAnswer(s: RecruitmentBotSession, index: number, q: RecruitQuestion, value: string) {
    const answers = (Array.isArray(s.answers) ? (s.answers as unknown as CandidateAnswer[]) : []).filter(
      (a) => a.questionId !== q.id,
    );
    if (value) answers.push({ questionId: q.id, label: q.label, value });
    const updated = await this.save(s.telegramUserId, {
      answers: answers as unknown as Prisma.InputJsonValue,
      step: `q:${index + 1}`,
    });
    await this.askNext(updated, index + 1);
  }

  private async askNext(s: RecruitmentBotSession, index: number) {
    const qs = await this.questions(s);
    const q = qs[index];
    if (!q) {
      await this.save(s.telegramUserId, { step: 'confirm' });
      await this.sendSummary({ ...s, step: 'confirm' });
      return;
    }
    const head = `<b>${index + 1}/${qs.length}. ${escapeHtml(q.label)}</b>${q.required ? '' : '\n<i>(ixtiyoriy)</i>'}`;
    const options = q.type === 'yesno' ? yesNoOptions() : q.type === 'choice' ? q.options ?? [] : null;
    const skip: InlineButton[][] = q.required ? [] : [[{ text: 'O‘tkazib yuborish', callback_data: `${RECRUIT_CALLBACK_PREFIX}skip` }]];
    if (options) {
      await this.send(s.chatId, head, s.tenantId, {
        inline_keyboard: [
          ...options.map((o, i) => [{ text: o.slice(0, 60), callback_data: `${RECRUIT_CALLBACK_PREFIX}a:${i}` }]),
          ...skip,
        ],
      });
      return;
    }
    await this.send(s.chatId, head, s.tenantId, skip.length ? { inline_keyboard: skip } : undefined);
  }

  private async sendSummary(s: RecruitmentBotSession) {
    const vacancy = s.vacancyId
      ? await this.prisma.vacancy.findUnique({ where: { id: s.vacancyId }, select: { title: true } })
      : null;
    const answers = Array.isArray(s.answers) ? (s.answers as unknown as CandidateAnswer[]) : [];
    const lines = [
      '<b>Anketangizni tekshiring:</b>',
      `Vakansiya: ${escapeHtml(vacancy?.title ?? '')}`,
      `F.I.Sh.: ${escapeHtml(s.fullName ?? '')}`,
      `Telefon: ${escapeHtml(s.phone ?? '')}`,
      ...answers.map((a) => `${escapeHtml(a.label)}: ${escapeHtml(a.value)}`),
    ];
    await this.send(s.chatId, lines.join('\n'), s.tenantId, {
      inline_keyboard: [
        [{ text: '✅ Yuborish', callback_data: `${RECRUIT_CALLBACK_PREFIX}ok` }],
        [{ text: '↺ Qaytadan to‘ldirish', callback_data: `${RECRUIT_CALLBACK_PREFIX}redo` }],
      ],
    });
  }

  private async submit(s: RecruitmentBotSession) {
    const vacancy = await this.openVacancy(s.tenantId, s.vacancyId);
    if (!vacancy || !s.fullName || !s.phone) {
      await this.prisma.recruitmentBotSession.delete({ where: { telegramUserId: s.telegramUserId } });
      await this.send(s.chatId, 'Afsuski, bu vakansiya yopildi. Havolani qayta ochib, boshqasini tanlang.', s.tenantId);
      return;
    }
    try {
      await this.recruitment.submitApplication(s.tenantId, vacancy.id, {
        fullName: s.fullName,
        phone: s.phone,
        answers: Array.isArray(s.answers) ? (s.answers as unknown as CandidateAnswer[]) : [],
        channel: 'telegram',
        telegramUserId: s.telegramUserId,
        telegramUsername: s.username,
      });
    } catch (e) {
      this.logger.warn(`bot application failed: ${e instanceof Error ? e.message : e}`);
      await this.send(s.chatId, 'Xatolik yuz berdi. Birozdan so‘ng qayta urinib ko‘ring.', s.tenantId);
      return;
    }
    await this.prisma.recruitmentBotSession.delete({ where: { telegramUserId: s.telegramUserId } });
    await this.send(
      s.chatId,
      `Rahmat, ${escapeHtml(s.fullName)}! Anketangiz «${escapeHtml(vacancy.title)}» vakansiyasi bo‘yicha qabul qilindi.\nHR mutaxassisi siz bilan tez orada bog‘lanadi. Natija shu chatga yuboriladi.`,
      s.tenantId,
    );
  }
}
