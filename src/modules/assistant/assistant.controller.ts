import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { AssistantService } from './assistant.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';
import { Roles } from '../../common/decorators/auth.decorators';

class ChatMessageDto {
  @IsIn(['user', 'assistant'])
  role: 'user' | 'assistant';

  @IsString()
  content: string;
}

class ChatDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatMessageDto)
  messages: ChatMessageDto[];
}

class TicketStatusDto {
  @IsIn(['OPEN', 'IN_PROGRESS', 'RESOLVED'])
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED';
}

class ProductAttrDto {
  @IsString()
  name: string;

  @IsString()
  value: string;
}

class ProductDescriptionDto {
  @IsString()
  title: string;

  @IsIn(['friendly', 'formal'])
  tone: 'friendly' | 'formal';

  @IsOptional()
  @IsString()
  notes?: string;

  @IsOptional()
  @IsString()
  category?: string;

  @IsOptional()
  @IsString()
  brand?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ProductAttrDto)
  attributes?: ProductAttrDto[];
}

@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  /** گفتگوی دستیار پشتیبانی — فقط فروشنده‌ی احرازشده */
  @UseGuards(TenantOwnershipGuard)
  @Post('chat')
  chat(@Body() dto: ChatDto) {
    return this.assistant.chat(dto.messages);
  }

  /** تولید توضیحات محصول با هوش مصنوعی — فقط فروشنده‌ی احرازشده */
  @UseGuards(TenantOwnershipGuard)
  @Post('product-description')
  productDescription(@Body() dto: ProductDescriptionDto) {
    return this.assistant.generateProductDescription(dto);
  }

  // ---------- مدیریت تیکت‌ها (فقط سوپرادمین؛ RolesGuard سراسری است) ----------
  @Roles('SUPER_ADMIN')
  @Get('tickets')
  listTickets(@Query('status') status?: string) {
    return this.assistant.listTickets(status);
  }

  @Roles('SUPER_ADMIN')
  @Patch('tickets/:id')
  setStatus(@Param('id') id: string, @Body() dto: TicketStatusDto) {
    return this.assistant.setStatus(id, dto.status);
  }
}
