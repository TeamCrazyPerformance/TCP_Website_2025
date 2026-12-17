import { DataSource, Repository } from 'typeorm';
import { Team } from './entities/team.entity';
import { TeamRole } from './entities/team-role.entity';
import { TeamMember } from './entities/team-member.entity';
import { User } from '../members/entities/user.entity';
import { removeUpload } from '../uploads/upload';
import { TeamsService } from './teams.service';

jest.mock('../uploads/upload', () => ({ removeUpload: jest.fn() }));

it('preserves referenced team images and removes only generated filenames', async () => {
  const name = 'team-1234567890123-12345.jpg';
  const url = '/teams/' + name;
  const find = jest.fn()
    .mockResolvedValueOnce([{ projectImage: 'https://example.org' + url + '?v=2' }])
    .mockResolvedValueOnce([]);
  const service = new TeamsService(
    { find } as unknown as Repository<Team>,
    {} as Repository<TeamRole>,
    {} as Repository<TeamMember>,
    {} as Repository<User>,
    {} as DataSource,
  );
  await service.deleteImage('/teams/default.jpg');
  await service.deleteImage(url);
  expect(removeUpload).not.toHaveBeenCalled();
  await service.deleteImage(url);
  expect(removeUpload).toHaveBeenCalledTimes(1);
  expect(removeUpload).toHaveBeenCalledWith(expect.stringContaining(name));
});
