import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { FeedbackType } from '@prisma/client';
import { TelegramBotClient, type InlineButton } from '../telegram/telegram-bot.client';
import { BroadcastsService } from './broadcasts.service';
import { FeedbackService } from './feedback.service';
import {
  FEEDBACK_MIN_LENGTH,
  FEEDBACK_MAX_LENGTH,
  FEEDBACK_TYPES,
  STATUS_LABELS_UZ,
  TYPE_ICONS,
  TYPE_LABELS_UZ,
  clip,
} from './feedback.constants';

export const FEEDBACK_CALLBACK_PREFIX = 'fb:';
export const BROADCAST_CALLBACK_PREFIX = 'bc:';
export const FEEDBACK_COMMANDS = ['/murojaat', '/murojaatlarim'] as const;
/** `t.me/<bot>?start=fb` opens the new-request flow straight away. */
export const FEEDBACK_START_CODE = 'fb';

const SESSION_TTL_MS = 30 * 60_000;

type TgMessage = {
  text?: string;
  chat: { id: number; type?: string };
  from?: { id: number };
};

type TgCallback = {
  id: string;
  from: { id: number };
  data?: string;
  message?: { message_id: number; chat: { id: number } };
};

type Session = {
  userId: string;
  tenantId: string;
  step: 'type' | 'anon' | 'text' | 'confirm' | 'reply';
  type?: FeedbackType;
  anonymous?: boolean;
  body?: string;
  feedbackId?: string;
  at: number;
};

@Injectable()
export class FeedbackBotService {
  private readonly sessions = new Map<string, Session>();

  constructor(
    private readonly bot: TelegramBotClient,
    private readonly feedback: FeedbackService,
    private readonly broadcasts: BroadcastsService,
  ) {}

  private session(fromId: string) {
    const s = this.sessions.get(fromId);
    if (s && Date.now() - s.at > SESSION_TTL_MS) {
      this.sessions.delete(fromId);
      return null;
    }
    return s ?? null;
  }

  private save(fromId: string, s: Session) {
    s.at = Date.now();
    this.sessions.set(fromId, s);
  }

  drop(fromId: string) {
    this.sessions.delete(fromId);
  }

  isCommand(text: string) {
    const cmd = text.split(/[\s@]/)[0];
    return (FEEDBACK_COMMANDS as readonly string[]).includes(cmd);
  }

  private send(chatId: string, text: string, tenantId: string | null, buttons?: InlineButton[][]) {
    return this.bot.sendMessage(chatId, text, { tenantId, buttons });
  }

  private async account(fromId: string, chatId: string) {
    const acc = await this.feedback.userForTelegram(fromId);
    if (!acc) {
      await this.send(
        chatId,
        'Murojaat yuborish uchun avval Worklyn akkauntingizni ulang: ilova yoki saytda «Telegram botga o‘tish» tugmasini bosing.',
        null,
      );
    }
    return acc;
  }

  private typeButtons(): InlineButton[][] {
    const btn = (t: FeedbackType) => ({ text: `${TYPE_ICONS[t]} ${TYPE_LABELS_UZ[t]}`, callback_data: `fb:t:${t}` });
    return [
      [btn('suggestion'), btn('complaint')],
      [btn('question'), btn('gratitude')],
      [{ text: 'Bekor qilish', callback_data: 'fb:x' }],
    ];
  }

  /** `/murojaat`, `/murojaatlarim` or `/start fb`. */
  async handleCommand(text: string, msg: TgMessage) {
    const chatId = String(msg.chat.id);
    const fromId = String(msg.from?.id ?? msg.chat.id);
    if (msg.chat.type && msg.chat.type !== 'private') {
      await this.send(chatId, 'Murojaatni faqat bot bilan shaxsiy chatda yuborish mumkin.', null);
      return;
    }
    const acc = await this.account(fromId, chatId);
    if (!acc) return;
    const cmd = text.split(/[\s@]/)[0];
    if (cmd === '/murojaatlarim') {
      await this.listMine(acc.userId, acc.tenantId, chatId);
      return;
    }
    this.save(fromId, { userId: acc.userId, tenantId: acc.tenantId, step: 'type', at: 0 });
    await this.send(
      chatId,
      '📝 Yangi murojaat\n\nTaklif, shikoyat yoki savolingizni HR bo‘limiga yuboring. Murojaat turini tanlang:',
      acc.tenantId,
      this.typeButtons(),
    );
  }

  private async listMine(userId: string, tenantId: string, chatId: string) {
    const rows = (await this.feedback.mine(userId)).slice(0, 8);
    if (!rows.length) {
      await this.send(chatId, 'Sizda hali murojaatlar yo‘q.', tenantId, [
        [{ text: '📝 Yangi murojaat', callback_data: 'fb:new' }],
      ]);
      return;
    }
    const lines = rows.map(
      (r) =>
        `${TYPE_ICONS[r.type]} №${r.number} · ${STATUS_LABELS_UZ[r.status]}${r.unread ? ' · 🔴 yangi javob' : ''}\n${clip(r.body, 120)}`,
    );
    const buttons: InlineButton[][] = rows
      .filter((r) => r.status === 'new' || r.status === 'in_progress')
      .slice(0, 4)
      .map((r) => [{ text: `✍️ №${r.number} ga yozish`, callback_data: `fb:r:${r.id}` }]);
    buttons.push([{ text: '📝 Yangi murojaat', callback_data: 'fb:new' }]);
    await this.send(chatId, `Sizning murojaatlaringiz:\n\n${lines.join('\n\n')}`, tenantId, buttons);
  }

  async handleCallback(cb: TgCallback) {
    const data = cb.data ?? '';
    const fromId = String(cb.from.id);
    const chatId = String(cb.message?.chat.id ?? cb.from.id);

    if (data.startsWith(BROADCAST_CALLBACK_PREFIX)) {
      const [, action, id] = data.split(':');
      if (action !== 'a' || !id || !/^[0-9a-f-]{36}$/i.test(id)) {
        await this.bot.answerCallback(cb.id, 'Noma’lum amal');
        return;
      }
      const res = await this.broadcasts.ackFromTelegram(fromId, id);
      await this.bot.answerCallback(cb.id, res.text, res.tenantId);
      if (cb.message && res.text.startsWith('Rahmat')) {
        await this.bot.call(
          (await this.bot.resolveConfig(res.tenantId)).botToken ?? '',
          'editMessageReplyMarkup',
          {
            chat_id: chatId,
            message_id: cb.message.message_id,
            reply_markup: { inline_keyboard: [[{ text: '✅ Tanishdim', callback_data: 'fb:noop' }]] },
          },
        );
      }
      return;
    }

    const [, action, a1, a2] = data.split(':');
    if (action === 'noop') {
      await this.bot.answerCallback(cb.id, 'Tasdiqlangan');
      return;
    }
    const acc = await this.feedback.userForTelegram(fromId);
    if (!acc) {
      await this.bot.answerCallback(cb.id, 'Akkaunt ulanmagan');
      return;
    }
    const { tenantId } = acc;
    const edit = (text: string) =>
      cb.message ? this.bot.editMessage(chatId, cb.message.message_id, text, tenantId) : Promise.resolve();

    if (action === 'new') {
      await this.bot.answerCallback(cb.id, '', tenantId);
      this.save(fromId, { userId: acc.userId, tenantId, step: 'type', at: 0 });
      await this.send(chatId, '📝 Murojaat turini tanlang:', tenantId, this.typeButtons());
      return;
    }

    if (action === 'x') {
      this.drop(fromId);
      await this.bot.answerCallback(cb.id, 'Bekor qilindi', tenantId);
      await edit('Murojaat bekor qilindi.');
      return;
    }

    if (action === 'r' && a1 && /^[0-9a-f-]{36}$/i.test(a1)) {
      try {
        const row = await this.feedback.getMine(acc.userId, a1);
        this.save(fromId, { userId: acc.userId, tenantId, step: 'reply', feedbackId: a1, at: 0 });
        await this.bot.answerCallback(cb.id, '', tenantId);
        await this.send(
          chatId,
          `✍️ Murojaat №${row.number} bo‘yicha javobingizni yozing (bekor qilish: /cancel):`,
          tenantId,
        );
      } catch {
        await this.bot.answerCallback(cb.id, 'Murojaat topilmadi', tenantId);
      }
      return;
    }

    if (action === 'rt' && a1 && /^[0-9a-f-]{36}$/i.test(a1) && /^[1-5]$/.test(a2 ?? '')) {
      try {
        await this.feedback.rateMine(acc.userId, a1, Number(a2));
        await this.bot.answerCallback(cb.id, 'Rahmat! Bahoyingiz qabul qilindi', tenantId);
        await edit(`Bahoyingiz: ${'⭐'.repeat(Number(a2))}\nRahmat!`);
      } catch (e) {
        const text = e instanceof BadRequestException || e instanceof NotFoundException ? e.message : 'Xatolik';
        await this.bot.answerCallback(cb.id, text, tenantId);
      }
      return;
    }

    const s = this.session(fromId);
    if (!s) {
      await this.bot.answerCallback(cb.id, 'Seans tugagan. Qaytadan: /murojaat', tenantId);
      return;
    }

    if (action === 't' && s.step === 'type' && (FEEDBACK_TYPES as string[]).includes(a1 ?? '')) {
      s.type = a1 as FeedbackType;
      s.step = 'anon';
      this.save(fromId, s);
      await this.bot.answerCallback(cb.id, '', tenantId);
      await edit(`Turi: ${TYPE_ICONS[s.type]} ${TYPE_LABELS_UZ[s.type]}`);
      await this.send(
        chatId,
        'Murojaat kimdan ekanini HR ko‘rsinmi?\n\n🕶 Anonim — HR ismingizni ko‘rmaydi, lekin javobni shu yerda olasiz.',
        tenantId,
        [
          [
            { text: '👤 Ismim bilan', callback_data: 'fb:an:0' },
            { text: '🕶 Anonim', callback_data: 'fb:an:1' },
          ],
        ],
      );
      return;
    }

    if (action === 'an' && s.step === 'anon' && (a1 === '0' || a1 === '1')) {
      s.anonymous = a1 === '1';
      s.step = 'text';
      this.save(fromId, s);
      await this.bot.answerCallback(cb.id, '', tenantId);
      await edit(s.anonymous ? '🕶 Anonim murojaat' : '👤 Ismingiz bilan');
      await this.send(chatId, `Murojaat matnini yozing (kamida ${FEEDBACK_MIN_LENGTH} belgi). Bekor qilish: /cancel`, tenantId);
      return;
    }

    if (action === 'ok' && s.step === 'confirm' && s.type && s.body) {
      try {
        const res = await this.feedback.createForUser(
          s.userId,
          { type: s.type, body: s.body, anonymous: s.anonymous },
          'telegram',
        );
        this.drop(fromId);
        await this.bot.answerCallback(cb.id, 'Yuborildi', tenantId);
        await edit(
          `✅ Murojaat №${res.number} qabul qilindi.\n\nHR javobi shu chatga va Worklyn ilovasiga keladi. Holatini ko‘rish: /murojaatlarim`,
        );
      } catch (e) {
        const text = e instanceof BadRequestException ? e.message : 'Yuborib bo‘lmadi, qayta urinib ko‘ring';
        await this.bot.answerCallback(cb.id, text, tenantId);
        if (e instanceof BadRequestException) await this.send(chatId, `❌ ${text}`, tenantId);
      }
      return;
    }

    if (action === 'edit' && s.step === 'confirm') {
      s.step = 'text';
      this.save(fromId, s);
      await this.bot.answerCallback(cb.id, '', tenantId);
      await edit('Matnni qaytadan yozing:');
      return;
    }

    await this.bot.answerCallback(cb.id, 'Bu tugma eskirgan', tenantId);
  }

  /** Free text while a session waits for it. Returns false when the message is not ours. */
  async handleMessage(msg: TgMessage) {
    const fromId = String(msg.from?.id ?? msg.chat.id);
    const s = this.session(fromId);
    if (!s) return false;
    const chatId = String(msg.chat.id);
    const text = String(msg.text ?? '').trim();

    if (s.step === 'type' || s.step === 'anon') {
      await this.send(chatId, 'Yuqoridagi tugmalardan birini tanlang yoki /cancel', s.tenantId);
      return true;
    }

    if (s.step === 'reply' && s.feedbackId) {
      if (!text) {
        await this.send(chatId, 'Javobni matn ko‘rinishida yozing.', s.tenantId);
        return true;
      }
      try {
        const res = await this.feedback.replyAsAuthor(s.userId, s.feedbackId, text.slice(0, FEEDBACK_MAX_LENGTH), 'telegram');
        this.drop(fromId);
        await this.send(
          chatId,
          res.reopened ? '✅ Javobingiz yuborildi, murojaat qayta ochildi.' : '✅ Javobingiz HR ga yuborildi.',
          s.tenantId,
        );
      } catch {
        this.drop(fromId);
        await this.send(chatId, 'Murojaat topilmadi.', s.tenantId);
      }
      return true;
    }

    if (s.step === 'text' || s.step === 'confirm') {
      if (text.length < FEEDBACK_MIN_LENGTH) {
        await this.send(chatId, `Matn juda qisqa — kamida ${FEEDBACK_MIN_LENGTH} belgi yozing.`, s.tenantId);
        return true;
      }
      s.body = text.slice(0, FEEDBACK_MAX_LENGTH);
      s.step = 'confirm';
      this.save(fromId, s);
      const type = s.type ?? 'suggestion';
      await this.send(
        chatId,
        `Tekshiring:\n\n${TYPE_ICONS[type]} ${TYPE_LABELS_UZ[type]} · ${s.anonymous ? '🕶 anonim' : '👤 ismingiz bilan'}\n\n${clip(s.body, 1500)}`,
        s.tenantId,
        [
          [
            { text: '✅ Yuborish', callback_data: 'fb:ok' },
            { text: '✏️ O‘zgartirish', callback_data: 'fb:edit' },
          ],
          [{ text: 'Bekor qilish', callback_data: 'fb:x' }],
        ],
      );
      return true;
    }
    return false;
  }

  async cancel(msg: TgMessage) {
    const fromId = String(msg.from?.id ?? msg.chat.id);
    if (!this.session(fromId)) return false;
    this.drop(fromId);
    await this.send(String(msg.chat.id), 'Bekor qilindi.', null);
    return true;
  }
}
