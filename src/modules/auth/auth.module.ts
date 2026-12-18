import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CertifyCodeService } from './services/certifyCode.service';
import { UserService } from './services/user.service';
import { FacebookStrategy } from './strategies/facebook.strategy';
import { MailerService } from 'src/sharedServices/mailer.service';
import { GoogleStrategy } from './strategies/google.strategy';
import { LocalStrategy } from './strategies/local.strategy';
import { JwtStrategy } from './strategies/jwt.strategy';
import { User, UserSchema } from './schemas/user.schema';
import { CertifyCode, CertifyCodeSchema } from './schemas/certifyCode.schema';
import { ConfigModule } from '@nestjs/config';
import { CacheService } from 'src/sharedServices/cache.service';
import { RefreshToken, RefreshTokenSchema } from './schemas/refreshToken.schema';
import { TokenService } from './services/token.service';

@Module({
    controllers: [AuthController],
    providers: [
        AuthService,
        CertifyCodeService,
        MailerService,
        CacheService,
        UserService,
        TokenService,
        FacebookStrategy,
        GoogleStrategy,
        LocalStrategy,
        JwtStrategy
    ],
    exports: [AuthService, CertifyCodeService, MailerService],
    imports: [
        ConfigModule.forRoot(),
        MongooseModule.forFeatureAsync([
            {
                name: User.name,
                useFactory: () => {
                    const schema = UserSchema;
                    schema.plugin(require('mongoose-slug-updater'));
                    return schema;
                },
            }
        ]),
        MongooseModule.forFeature([
            {
                name: CertifyCode.name,
                schema: CertifyCodeSchema
            },
            {
                name: RefreshToken.name,
                schema: RefreshTokenSchema
            }
        ]),
        JwtModule.register({
            secret: process.env.JWT_SECRET,
            // Short-lived: a stolen access token stops working soon. The refresh
            // token keeps people logged in.
            signOptions: { expiresIn: process.env.ACCESS_TOKEN_TTL || '15m' },
        }),
    ],
})
export class AuthModule { }
