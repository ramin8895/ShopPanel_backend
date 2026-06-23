import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { QuestionsService } from './questions.service';
import { TenantOwnershipGuard } from '../../common/guards/tenant-ownership.guard';

class AnswerQuestionDto {
  @IsOptional() @IsString() @MaxLength(2000) answer?: string;
  @IsOptional() @IsBoolean() isPublished?: boolean;
}

@UseGuards(TenantOwnershipGuard)
@Controller('questions')
export class QuestionsController {
  constructor(private readonly questions: QuestionsService) {}

  @Get()
  findAll(@Query('filter') filter?: 'answered' | 'unanswered') {
    return this.questions.findAll(filter);
  }

  @Patch(':id')
  answer(@Param('id') id: string, @Body() dto: AnswerQuestionDto) {
    return this.questions.answer(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.questions.remove(id);
  }
}
