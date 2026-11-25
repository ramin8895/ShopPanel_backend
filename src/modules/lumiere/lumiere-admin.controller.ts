import {
  All,
  Controller,
  HttpException,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Roles } from '../../common/decorators/auth.decorators';
import {
  AuthUser,
  CurrentUser,
} from '../../common/decorators/current-user.decorator';
import { AuditService } from '../audit/audit.service';
import { LumiereService } from './lumiere.service';

const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'] as const;
type Method = (typeof METHODS)[number];

/**
 * Super-admin gateway to lumiere-api (`/api/admin/lumiere/*` here →
 * `/api/admin/*` there, HMAC-signed). The admin UI talks only to nexcart-api,
 * so the browser never sees the shared secret and lumiere-api stays loopback.
 *
 * Writes are audit-logged (method, path, status; never the body).
 */
@Roles('SUPER_ADMIN')
@Controller('admin/lumiere')
export class LumiereAdminController {
  constructor(
    private readonly lumiere: LumiereService,
    private readonly audit: AuditService,
  ) {}

  @All('*')
  async forward(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @CurrentUser() user: AuthUser,
  ) {
    const method = req.method.toUpperCase() as Method;
    if (!METHODS.includes(method)) {
      throw new HttpException('متد مجاز نیست.', 405);
    }

    const pathOnly = req.originalUrl.split('?')[0];
    const rest = pathOnly.replace(/^.*\/admin\/lumiere\/?/, '').replace(/\/$/, '');

    const result = await this.lumiere.proxyAdmin(
      method,
      rest,
      req.query as Record<string, unknown>,
      req.body,
    );

    if (method !== 'GET') {
      await this.audit.log({
        actorId: user.userId,
        actorEmail: user.email,
        role: user.role,
        action: `lumiere.${method.toLowerCase()}`,
        targetType: 'Lumiere',
        meta: { path: rest, status: result.status },
      });
    }

    if (result.status >= 400) {
      throw new HttpException(result.body as object | string, result.status);
    }
    res.status(result.status);
    return result.body;
  }
}
