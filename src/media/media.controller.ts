import { Controller, Get, Post, Body, Patch, Param, Delete, UseInterceptors, UploadedFile, Res, UploadedFiles, BadRequestException, HttpStatus } from '@nestjs/common';
import { MediaService } from './media.service';
import { CreateMediaDto } from './dto/create-media.dto';
import { UpdateMediaDto } from './dto/update-media.dto';
import { AnyFilesInterceptor, FileFieldsInterceptor, FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import ffmpeg from 'fluent-ffmpeg';
import * as fs from 'fs';
import { Response } from 'express';
import * as path from 'path';
import archiver from 'archiver';
import * as tmp from 'tmp';
import { tmpdir } from 'os';
import { v4 as uuidv4 } from 'uuid';
import { Readable } from 'stream';
import multer, { diskStorage } from 'multer';


@Controller('media')
export class MediaController {
  constructor(private readonly mediaService: MediaService) { }

  @Post()
  create(@Body() createMediaDto: CreateMediaDto) {
    return this.mediaService.create(createMediaDto);
  }

  @Get()
  findAll() {
    return this.mediaService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.mediaService.findOne(+id);
  }

  @Patch(':id')
  update(@Param('id') id: string, @Body() updateMediaDto: UpdateMediaDto) {
    return this.mediaService.update(+id, updateMediaDto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.mediaService.remove(+id);
  }

  @Post('trim')
  @UseInterceptors(FileInterceptor('file'))
  async trimVideo(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { startTime: string; endTime: string },
    @Res() res: Response,
  ): Promise<void> {
    const { startTime, endTime } = body;

    const tempInputPath = path.join(tmpdir(), `${uuidv4()}-input.mp4`);
    const tempOutputPath = path.join(tmpdir(), `${uuidv4()}-output.mp4`);

    // Save buffer to temp file
    await fs.promises.writeFile(tempInputPath, file.buffer);

    try {
      await new Promise((resolve, reject) => {
        ffmpeg(tempInputPath)
          .setStartTime(Number(startTime))
          .setDuration(Number(endTime) - Number(startTime))
          .output(tempOutputPath)
          .on('end', resolve)
          .on('error', reject)
          .run();
      });

      // Stream the trimmed file as download
      res.download(tempOutputPath, 'trimmed.mp4', async () => {
        await fs.promises.unlink(tempInputPath);
        await fs.promises.unlink(tempOutputPath);
      });
    } catch (error) {
      await fs.promises.unlink(tempInputPath).catch(() => { });
      await fs.promises.unlink(tempOutputPath).catch(() => { });
      throw error;
    }
  }

  @Post('extract-frame')
  @UseInterceptors(FileInterceptor('file'))
  async extractFrames(
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { interval: number; format: string },
    @Res() res: Response,
  ): Promise<void> {
    const { interval, format } = body;

    const tmpDir = tmp.dirSync({ unsafeCleanup: true });
    const inputPath = path.join(tmpDir.name, file.originalname);
    fs.writeFileSync(inputPath, file.buffer);

    const outputPattern = path.join(tmpDir.name, `frame-%03d.${format}`);

    await new Promise((resolve, reject) => {
      ffmpeg(inputPath)
        .outputOptions([`-vf fps=1/${interval}`])
        .output(outputPattern)
        .on('end', resolve)
        .on('error', reject)
        .run();
    });

    const archive = archiver('zip');
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename=frames.zip',
    });
    archive.pipe(res);

    const files = fs.readdirSync(tmpDir.name).filter(f => f.startsWith('frame-'));
    for (const fileName of files) {
      archive.file(path.join(tmpDir.name, fileName), { name: fileName });
    }

    archive.finalize();
    archive.on('end', () => tmpDir.removeCallback());
  }

  @Post('overlay')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'file', maxCount: 1 },
        { name: 'image', maxCount: 1 },
      ],
      {
        storage: diskStorage({
          destination: './uploads',
          filename: (_req, file, cb) => {
            const ext = path.extname(file.originalname);
            cb(null, `${uuidv4()}${ext}`);
          },
        }),
      },
    ),
  )
  async overlayVideo(
    @UploadedFiles()
    files: {
      file?: Express.Multer.File[];
      image?: Express.Multer.File[];
    },
    @Body() body,
    @Res() res: Response,
  ) {
    const videoFile = files.file?.[0];
    const overlayImage = files.image?.[0];
    const { type, text, x, y, opacity, size } = body;

    if (!videoFile) {
      return res.status(400).send('No video file provided.');
    }

    const videoPath = videoFile.path;
    const outputFileName = `${uuidv4()}.mp4`;
    const outputPath = path.join('./outputs', outputFileName);

    const xPos = `${x}%`;
    const yPos = `${y}%`;
    const overlayOpacity = parseInt(opacity) / 100;

    const fontSizeMap = {
      small: 24,
      medium: 48,
      large: 72,
    };

    const imageSizeMap = {
      small: '96x96',
      medium: '160x160',
      large: '256x256',
    };

    let imagePath

    try {
      fs.mkdirSync('./outputs', { recursive: true });

      let command = ffmpeg(videoPath).outputOptions('-y');

      if (type === 'text' && text) {
        command = command.videoFilter([
          `drawtext=fontfile=/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf:text='${text}':x=w*${parseInt(x) / 100}-text_w/2:y=h*${parseInt(y) / 100}-text_h/2:fontsize=${fontSizeMap[size] || 48}:fontcolor=white@${overlayOpacity}`,
        ]);
      } else if (type === 'image' && overlayImage) {
        imagePath = overlayImage.path;
        const scale = imageSizeMap[size] || '80x80';
        command = command
          .input(imagePath)
          .complexFilter([
            `[1:v]scale=${scale}[overlayimg]`,
            `[0:v][overlayimg]overlay=x=W*${parseInt(x) / 100}-overlay_w/2:y=H*${parseInt(y) / 100}-overlay_h/2:format=auto,format=yuv420p`,
          ]);
      }

      command
        .on('end', () => {
          const stream = fs.createReadStream(outputPath);
          res.setHeader('Content-Type', 'video/mp4');
          res.setHeader('Content-Disposition', 'attachment; filename=overlayed-video.mp4');
          stream.pipe(res);

          stream.on('close', () => {
            [videoPath, imagePath, outputPath].forEach((file) => {
              if (file && fs.existsSync(file)) {
                fs.unlink(file, (err) => {
                  if (err) console.error(`Failed to delete ${file}:`, err);
                });
              }
            });
          });


        })
        .on('error', (err) => {
          console.error('FFmpeg error:', err);
          res.status(500).send('Video processing failed.');
        })
        .save(outputPath);
    } catch (err) {
      console.error(err);
      res.status(500).send('Unexpected error.');
    }
  }

}
