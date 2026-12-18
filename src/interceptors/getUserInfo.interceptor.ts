import { Injectable, NestInterceptor, ExecutionContext, CallHandler } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Observable } from 'rxjs';
import { JwtService } from '@nestjs/jwt';
import { Model } from 'mongoose';
import { User, UserDocument } from '../modules/auth/schemas/user.schema';

@Injectable()
export class GetUserInfoInterceptor implements NestInterceptor {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
    private readonly jwtService: JwtService
  ) { }

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    try {
      const request = context.switchToHttp().getRequest()
      if (!request.user) {
        const jwt = request.headers['authorization']
        if (jwt) {
          // Verify, not just decode: anyone can forge an unsigned payload.
          const payload: any = this.jwtService.verify(jwt.replace('Bearer ', ''), {
            secret: process.env.JWT_SECRET,
          })
          if (payload?.sub) {
            const user = await this.userModel.findOne({ _id: payload.sub });
            // A blocked account is treated as signed out.
            if (user && !user.block) {
              request.user = user
            }
          }
        }
      }
    } finally {
      return next
        .handle()
        .pipe();
    }
  }
}
