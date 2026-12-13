import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { LinkController } from './link.controller';
import { LinkService } from './link.service';
import { ProjectService } from '../projects/project.service';
import { UpdateLinkDTO } from './dto/updateLink.dto';
import { DeleteLinkDTO } from './dto/deleteLink.dto';
import { LinkEntity } from './link.entity';
import { ProjectEntity } from '../projects/project.entity';

describe('LinkController', () => {
  let controller: LinkController;
  let linkService: LinkService;
  let projectService: ProjectService;

  const mockProjectEntity = {
    id: 'test-project-id',
    apiKey: 'test-api-key',
    baseUrl: 'https://example.com',
    fallbackUrl: 'https://example.com/fallback',
    appstoreId: null,
    playstoreId: null,
    iosScheme: null,
    androidScheme: null,
    userId: 'test-user-id',
    name: 'Test Project',
    user: null,
    links: [],
    generateApiKey: jest.fn(),
  } as unknown as ProjectEntity;

  const mockLinkEntity = {
    id: 'test-link-id',
    url: 'https://example.com',
    title: 'Test Link',
    description: 'Test Description',
    imageUrl: 'https://example.com/image.jpg',
    fallbackUrlOverride: null,
    additionalMetadata: {},
    properties: {},
    lifetimeClicks: 0,
    createdAt: new Date(),
    project: mockProjectEntity,
    interactions: [],
    generateCustomUid: jest.fn(),
  } as unknown as LinkEntity;

  const mockLinkService = {
    createLink: jest.fn(),
    findLinkById: jest.fn(),
    updateLink: jest.fn(),
    deleteLink: jest.fn(),
  };

  const mockProjectService = {
    authorize: jest.fn(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [LinkController],
      providers: [
        {
          provide: LinkService,
          useValue: mockLinkService,
        },
        {
          provide: ProjectService,
          useValue: mockProjectService,
        },
      ],
    }).compile();

    controller = module.get<LinkController>(LinkController);
    linkService = module.get<LinkService>(LinkService);
    projectService = module.get<ProjectService>(ProjectService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('AuthenticateAndCreateLink (POST /link)', () => {
    const mockReq = {
      headers: { host: 'r-api.example.test' },
    } as unknown as Request;

    const validCreateDto = {
      projectId: 'test-project-id',
      apiKey: 'test-api-key',
      url: 'https://example.com/target',
    } as any;

    it('returns the created short URL string unchanged on success', async () => {
      mockProjectService.authorize.mockResolvedValue(true);
      mockLinkService.createLink.mockResolvedValue('abc123');

      const result = await controller.AuthenticateAndCreateLink(
        validCreateDto,
        mockReq,
      );

      expect(result).toBe('https://r-api.example.test/abc123');
    });

    it('throws 400 when body or projectId is missing instead of returning 201 text', async () => {
      await expect(
        controller.AuthenticateAndCreateLink(null as any, mockReq),
      ).rejects.toThrow(
        new HttpException('Invalid request - missing body', HttpStatus.BAD_REQUEST),
      );

      await expect(
        controller.AuthenticateAndCreateLink(
          { apiKey: 'test-api-key', url: 'https://example.com' } as any,
          mockReq,
        ),
      ).rejects.toThrow(
        new HttpException('Missing projectId', HttpStatus.BAD_REQUEST),
      );
      expect(mockProjectService.authorize).not.toHaveBeenCalled();
    });

    it('throws 403 when project authorization fails', async () => {
      mockProjectService.authorize.mockResolvedValue(false);

      await expect(
        controller.AuthenticateAndCreateLink(validCreateDto, mockReq),
      ).rejects.toThrow(
        new HttpException('Unauthorized', HttpStatus.FORBIDDEN),
      );
    });

    it('propagates HttpException and maps repository/DB errors to 4xx/5xx', async () => {
      mockProjectService.authorize.mockResolvedValue(true);
      mockLinkService.createLink.mockRejectedValueOnce(
        new HttpException(
          'Custom shortcode already exists. Please choose a different one.',
          HttpStatus.BAD_REQUEST,
        ),
      );

      await expect(
        controller.AuthenticateAndCreateLink(validCreateDto, mockReq),
      ).rejects.toThrow(HttpException);

      mockLinkService.createLink.mockRejectedValueOnce(
        new Error('database timeout'),
      );
      await expect(
        controller.AuthenticateAndCreateLink(validCreateDto, mockReq),
      ).rejects.toThrow(
        new HttpException('database timeout', HttpStatus.INTERNAL_SERVER_ERROR),
      );
    });
  });

  describe('updateLink', () => {
    const updateLinkDto: UpdateLinkDTO = {
      projectId: 'test-project-id',
      apiKey: 'test-api-key',
      url: 'https://updated-example.com',
      title: 'Updated Title',
      description: 'Updated Description',
    };

    it('should successfully update a link', async () => {
      // Arrange
      const updatedLink = { ...mockLinkEntity, ...updateLinkDto };
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(true);
      mockLinkService.updateLink.mockResolvedValue(updatedLink);

      // Act
      const result = await controller.updateLink('test-link-id', updateLinkDto);

      // Assert
      expect(mockLinkService.findLinkById).toHaveBeenCalledWith('test-link-id');
      expect(mockProjectService.authorize).toHaveBeenCalledWith('test-project-id', 'test-api-key');
      expect(mockLinkService.updateLink).toHaveBeenCalledWith('test-link-id', updateLinkDto);
      expect(result).toEqual({
        message: 'Link updated successfully',
        link: expect.objectContaining({
          id: 'test-link-id',
          url: 'https://updated-example.com',
          title: 'Updated Title',
          description: 'Updated Description',
        }),
      });
    });

    it('should throw 404 when link is not found', async () => {
      // Arrange
      mockLinkService.findLinkById.mockResolvedValue(null);

      // Act & Assert
      await expect(controller.updateLink('non-existent-id', updateLinkDto))
        .rejects
        .toThrow(new HttpException('Link not found', HttpStatus.NOT_FOUND));
    });

    it('should throw 403 when API key is invalid', async () => {
      // Arrange
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(false);

      // Act & Assert
      await expect(controller.updateLink('test-link-id', updateLinkDto))
        .rejects
        .toThrow(new HttpException('Unauthorized - invalid API key for this link', HttpStatus.FORBIDDEN));
    });

    it('should throw 400 when project ID mismatch', async () => {
      // Arrange
      const mismatchDto = { ...updateLinkDto, projectId: 'different-project-id' };
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(true); // Authorization passes first

      // Act & Assert
      await expect(controller.updateLink('test-link-id', mismatchDto))
        .rejects
        .toThrow(new HttpException('Project ID mismatch', HttpStatus.BAD_REQUEST));
    });

    it('should throw 400 when request body is missing', async () => {
      // Act & Assert
      await expect(controller.updateLink('test-link-id', null as any))
        .rejects
        .toThrow(new HttpException('Invalid request - missing body', HttpStatus.BAD_REQUEST));
    });

    it('should throw 400 when link ID is missing', async () => {
      // Act & Assert
      await expect(controller.updateLink('', updateLinkDto))
        .rejects
        .toThrow(new HttpException('Missing link ID', HttpStatus.BAD_REQUEST));
    });
  });

  describe('deleteLink', () => {
    const deleteLinkDto: DeleteLinkDTO = {
      projectId: 'test-project-id',
      apiKey: 'test-api-key',
    };

    it('should successfully delete a link', async () => {
      // Arrange
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(true);
      mockLinkService.deleteLink.mockResolvedValue(undefined);

      // Act
      const result = await controller.deleteLink('test-link-id', deleteLinkDto);

      // Assert
      expect(mockLinkService.findLinkById).toHaveBeenCalledWith('test-link-id');
      expect(mockProjectService.authorize).toHaveBeenCalledWith('test-project-id', 'test-api-key');
      expect(mockLinkService.deleteLink).toHaveBeenCalledWith('test-link-id');
      expect(result).toEqual({
        message: 'Link deleted successfully',
        linkId: 'test-link-id',
      });
    });

    it('should throw 404 when link is not found', async () => {
      // Arrange
      mockLinkService.findLinkById.mockResolvedValue(null);

      // Act & Assert
      await expect(controller.deleteLink('non-existent-id', deleteLinkDto))
        .rejects
        .toThrow(new HttpException('Link not found', HttpStatus.NOT_FOUND));
    });

    it('should throw 403 when API key is invalid', async () => {
      // Arrange
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(false);

      // Act & Assert
      await expect(controller.deleteLink('test-link-id', deleteLinkDto))
        .rejects
        .toThrow(new HttpException('Unauthorized - invalid API key for this link', HttpStatus.FORBIDDEN));
    });

    it('should throw 400 when project ID mismatch', async () => {
      // Arrange
      const mismatchDto = { ...deleteLinkDto, projectId: 'different-project-id' };
      mockLinkService.findLinkById.mockResolvedValue(mockLinkEntity);
      mockProjectService.authorize.mockResolvedValue(true); // Authorization passes first

      // Act & Assert
      await expect(controller.deleteLink('test-link-id', mismatchDto))
        .rejects
        .toThrow(new HttpException('Project ID mismatch', HttpStatus.BAD_REQUEST));
    });

    it('should throw 400 when request body is missing', async () => {
      // Act & Assert
      await expect(controller.deleteLink('test-link-id', null as any))
        .rejects
        .toThrow(new HttpException('Invalid request - missing body', HttpStatus.BAD_REQUEST));
    });

    it('should throw 400 when link ID is missing', async () => {
      // Act & Assert
      await expect(controller.deleteLink('', deleteLinkDto))
        .rejects
        .toThrow(new HttpException('Missing link ID', HttpStatus.BAD_REQUEST));
    });
  });
});
