import { Body, Controller, Get, HttpException, HttpStatus, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../auth/decorators';
import { SkipTenant } from '../tenant/decorators';
import { PublicApplyDto } from './recruitment.dto';
import { RecruitmentService } from './recruitment.service';

const APPLY_WINDOW_MS = 60 * 60 * 1000;
const MAX_APPLIES_PER_IP = 20;

/** Candidate-facing career page: open vacancies and the application form (no login). */
@ApiTags('public-careers')
@Public()
@SkipTenant()
@Controller('public/careers')
export class PublicCareersController {
  private readonly applies = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly svc: RecruitmentService) {}

  @Get(':token')
  career(@Param('token') token: string) {
    return this.svc.publicCareer(token);
  }

  @Post(':token/apply')
  apply(@Param('token') token: string, @Body() dto: PublicApplyDto, @Req() req: Request) {
    this.throttle(req.ip || req.socket.remoteAddress || 'unknown');
    return this.svc.applyPublic(token, dto);
  }

  private throttle(ip: string) {
    const now = Date.now();
    if (this.applies.size > 5000) {
      for (const [k, b] of this.applies) if (now >= b.resetAt) this.applies.delete(k);
    }
    const bucket = this.applies.get(ip);
    if (!bucket || now >= bucket.resetAt) {
      this.applies.set(ip, { count: 1, resetAt: now + APPLY_WINDOW_MS });
      return;
    }
    bucket.count += 1;
    if (bucket.count > MAX_APPLIES_PER_IP) {
      throw new HttpException('Juda ko‘p urinish. Keyinroq qayta urinib ko‘ring.', HttpStatus.TOO_MANY_REQUESTS);
    }
  }
}
