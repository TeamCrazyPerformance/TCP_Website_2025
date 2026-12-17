import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull, Not } from 'typeorm';
import { generated } from '../uploads/references';
import { removeUpload } from '../uploads/upload';
import * as fs from 'fs';
import * as path from 'path';
import { User } from './entities/user.entity';
import { PublicUserDto } from './dto/public-user.dto';
import { UserRole } from './entities/enums/user-role.enum';

@Injectable()
export class MembersService {
  private readonly profilesPath = path.join(process.cwd(), 'uploads', 'profiles');

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {
    // uploads/profiles 디렉토리 생성
    this.ensureProfilesDir();
  }

  private ensureProfilesDir(): void {
    if (!fs.existsSync(this.profilesPath)) {
      fs.mkdirSync(this.profilesPath, { recursive: true });
    }
  }

  async getPublicMemberList(): Promise<PublicUserDto[]> {
    const users = await this.userRepository.find({
      where: {
        deleted_at: IsNull(),
        role: Not(UserRole.GUEST),
      },
    });
    return users.map((user) => ({
      name: user.name,
      profile_image: user.profile_image && user.profile_image !== 'default_profile_image.png'
        ? (user.profile_image.startsWith('http') ? user.profile_image : `/profiles/${user.profile_image}`)
        : null,
      self_description: user.self_description,
      education_status: user.education_status,
      ...(user.is_public_email && { email: user.email }),
      ...(user.is_public_tech_stack && { tech_stack: user.tech_stack }),
      ...(user.is_public_github_username && { github_username: user.github_username }),
      ...(user.is_public_portfolio_link && { portfolio_link: user.portfolio_link }),
      ...(user.is_public_current_company && { current_company: user.current_company }),
    }));
  }

  /**
   * @description 사용자의 프로필 이미지를 업데이트합니다.
   * @param userId 사용자 ID
   * @param file 업로드된 파일
   * @returns 업데이트된 프로필 이미지 경로
   */
  async updateProfileImage(
    userId: string,
    file: Express.Multer.File,
  ): Promise<{ profile_image: string }> {
    // 1. 사용자 조회
    const user = await this.userRepository.findOneBy({ id: userId });
    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    const previous = user.profile_image;
    user.profile_image = file.filename;
    await this.userRepository.save(user);
    await this.removePersonalImage(previous);
    return { profile_image: '/profiles/' + file.filename };
  }

  private async removePersonalImage(name: string | null) {
    // Only our own generated names. Never remove shared defaults or external paths.
    if (name && generated.profiles.test(name)) {
      await removeUpload(path.join(this.profilesPath, name));
    }
  }

  /**
   * @description 사용자의 역할 및 상태에 따라 기본 프로필 이미지 파일명을 반환합니다.
   * @param user 사용자 엔티티
   * @returns 기본 프로필 이미지 파일명 (확장자 포함)
   */
  private getDefaultImageName(user: User): string {
    if (user.role === UserRole.ADMIN) {
      return 'default_admin_profile_image.webp';
    }
    if (user.education_status === '졸업') {
      return 'default_graduate_profile_image.webp';
    }
    return 'default_profile_image.webp';
  }

  /**
   * @description 사용자의 프로필 이미지를 삭제(기본 이미지로 초기화)합니다.
   * @param userId 사용자 ID
   */
  async deleteProfileImage(userId: string): Promise<{ profile_image: string }> {
    const user = await this.userRepository.findOneBy({ id: userId });
    if (!user) {
      throw new NotFoundException('사용자를 찾을 수 없습니다.');
    }

    // 기본 이미지 결정
    const defaultImageName = this.getDefaultImageName(user);

    const previous = user.profile_image;
    user.profile_image = defaultImageName;
    await this.userRepository.save(user);
    await this.removePersonalImage(previous);

    return { profile_image: `/profiles/${defaultImageName}` };
  }
}
