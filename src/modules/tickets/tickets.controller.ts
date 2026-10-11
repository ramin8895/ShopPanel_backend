import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { TicketsService } from './tickets.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { Roles } from '../../common/decorators/auth.decorators';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AdminReplyTicketDto,
  AdminUpdateTicketDto,
  CreateTicketDto,
  ListTicketsQuery,
  ReplyTicketDto,
} from './dto/ticket.dto';

/** تیکت‌های پشتیبانی فروشنده (پنل فروشنده، با هدر x-tenant-id) */
@UseGuards(TenantOwnershipGuard)
@Controller('tickets')
export class SellerTicketsController {
  constructor(
    private readonly tickets: TicketsService,
    private readonly cls: ClsService,
  ) {}

  private tenantId() {
    return this.cls.get<string>('tenantId');
  }

  @Get()
  list() {
    return this.tickets.sellerList(this.tenantId());
  }

  @Get('unread-count')
  unread() {
    return this.tickets.sellerUnreadCount(this.tenantId());
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.tickets.sellerGet(this.tenantId(), id);
  }

  @Post()
  create(@Body() dto: CreateTicketDto, @CurrentUser() user: AuthUser) {
    return this.tickets.sellerCreate(this.tenantId(), user, dto);
  }

  @Post(':id/messages')
  reply(@Param('id') id: string, @Body() dto: ReplyTicketDto, @CurrentUser() user: AuthUser) {
    return this.tickets.sellerReply(this.tenantId(), user, id, dto);
  }

  @Post(':id/resolve')
  @HttpCode(200)
  resolve(@Param('id') id: string) {
    return this.tickets.sellerResolve(this.tenantId(), id);
  }
}

/** صندوق تیکت‌ها در پنل سوپرادمین (تیکت‌های فروشنده + دستیار) */
@Roles('SUPER_ADMIN')
@Controller('admin/tickets')
export class AdminTicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get()
  list(@Query() q: ListTicketsQuery) {
    return this.tickets.adminList(q);
  }

  @Get('unread-count')
  unread() {
    return this.tickets.adminUnreadCount();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.tickets.adminGet(id);
  }

  @Post(':id/messages')
  reply(@Param('id') id: string, @Body() dto: AdminReplyTicketDto, @CurrentUser() user: AuthUser) {
    return this.tickets.adminReply(id, user, dto);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: AdminUpdateTicketDto, @CurrentUser() user: AuthUser) {
    return this.tickets.adminUpdate(id, user, dto);
  }
}
