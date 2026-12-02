import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateScheduleDto } from './dto';

async function validateCreateBody(body: Record<string, unknown>) {
  const dto = plainToInstance(CreateScheduleDto, body);
  return validate(dto, { whitelist: true, forbidNonWhitelisted: true });
}

describe('CreateScheduleDto', () => {
  it('accepts optional isActive on create (UI «Активный» checkbox)', async () => {
    const errors = await validateCreateBody({
      name: "O'quvchi",
      code: '001',
      kind: 'hourly',
      startTime: '14:00',
      endTime: '18:00',
      graceMinutes: 1,
      isActive: true,
    });
    assert.equal(
      errors.length,
      0,
      errors.map((e) => Object.values(e.constraints ?? {})).flat().join('; '),
    );
  });

  it('still requires name', async () => {
    const errors = await validateCreateBody({ isActive: false });
    assert.ok(errors.some((e) => e.property === 'name'));
  });
});
