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
import { exec, spawn } from 'child_process';
import { randomUUID } from 'crypto';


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

  @Post('speed')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: './uploads',
        filename: (_, file, callback) => {
          const ext = path.extname(file.originalname);
          const filename = `${uuidv4()}${ext}`;
          callback(null, filename);
        },
      }),
    }),
  )

  async changeSpeed(
    @UploadedFile() file: Express.Multer.File,
    @Body('speed') speed: string,
    @Res() res: Response,
  ) {
    const inputPath = file.path;
    const outputFilename = `speed-${speed}x-${file.filename}`;
    const outputPath = path.join('./uploads', outputFilename);

    const ffmpeg = spawn('ffmpeg', [
      '-i',
      inputPath,
      '-filter_complex',
      `[0:v]setpts=${(1 / parseFloat(speed)).toFixed(2)}*PTS[v];[0:a]atempo=${parseFloat(speed)}[a]`,
      '-map', '[v]',
      '-map', '[a]',
      outputPath,
    ]);

    ffmpeg.on('close', (code) => {
      if (code === 0) {
        const stream = fs.createReadStream(outputPath);
        stream.pipe(res);
        stream.on('close', () => {
          fs.unlinkSync(inputPath);
          fs.unlinkSync(outputPath);
        });
      } else {
        res.status(500).send('Error processing video');
        fs.unlinkSync(inputPath);
      }
    });
  }

  @Post('video-to-audio')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: diskStorage({
        destination: './uploads',
        filename: (_req, file, cb) => {
          const uniqueName = `${uuidv4()}${path.extname(file.originalname)}`;
          cb(null, uniqueName);
        },
      }),
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype.startsWith('video/')) {
          return cb(new BadRequestException('Only video files are allowed'), false);
        }
        cb(null, true);
      },
    }),
  )
  async convertVideoToAudio(
    @UploadedFile() file: Express.Multer.File,
    @Res() res: Response,
  ) {
    if (!file) {
      throw new BadRequestException('No video file uploaded');
    }

    try {
      const audioPath = await this.mediaService.createAudioFromVideo(file.path);

      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Disposition', `attachment; filename="audio.mp3"`);

      const stream = fs.createReadStream(audioPath);
      stream.pipe(res);

      // Optional: Delete temp files after sending
      stream.on('end', () => {
        fs.unlinkSync(file.path);
        fs.unlinkSync(audioPath);
      });
    } catch (err) {
      console.error('Audio extraction failed:', err);
      throw new BadRequestException('Failed to extract audio');
    }
  }





  @Post('trim-audio')
  @UseInterceptors(FileInterceptor('file'))
  async trimAudio(@UploadedFile() file: Express.Multer.File, @Body() body: any, @Res() res: Response) {
    if (!file || !file.buffer) {
      return res.status(400).send('File is required');
    }

    const { startTime, endTime } = body;

    // Generate temp file paths
    const tempInputPath = path.join(tmpdir(), `${uuidv4()}_${file.originalname}`);
    const tempOutputPath = path.join(tmpdir(), `trimmed_${uuidv4()}.mp3`);

    try {
      // Write buffer to temp input file
      fs.writeFileSync(tempInputPath, file.buffer);

      // Build FFmpeg command
      const command = `ffmpeg -i "${tempInputPath}" -ss ${startTime} -to ${endTime} -c copy "${tempOutputPath}"`;

      await this.executeCommand(command);

      // Read trimmed file from disk into buffer
      const trimmedAudio = fs.readFileSync(tempOutputPath);

      // Clean up temp files
      fs.unlinkSync(tempInputPath);
      fs.unlinkSync(tempOutputPath);

      // Return response
      res.setHeader('Content-Type', 'audio/mpeg');
      res.setHeader('Content-Disposition', 'attachment; filename="trimmed_audio.mp3"');
      res.send(trimmedAudio);

    } catch (error) {
      console.error('Error trimming audio:', error);
      res.status(500).send('Error processing the audio file');
    }
  }

  private executeCommand(command: string): Promise<void> {
    return new Promise((resolve, reject) => {
      exec(command, (err, stdout, stderr) => {
        if (err) {
          console.error(stderr);
          reject(stderr);
        } else {
          resolve();
        }
      });
    });
  }




  @Post('adjust-audio-volume')
  @UseInterceptors(FileInterceptor('file'))
  async adjustAudioVolume(
    @UploadedFile() file: Express.Multer.File,
    @Body('volume') volume: string,
    @Res() res: Response,
  ) {
    const volumeLevel = parseFloat(volume); // Convert volume to float

    // Convert Buffer to Readable stream
    const fileStream = new Readable();
    fileStream.push(file.buffer);  // Push the buffer as the content of the stream
    fileStream.push(null);  // Signal the end of the stream

    // Set up ffmpeg to process the file in-memory
    try {
      res.setHeader('Content-Type', 'audio/mpeg'); // Set the response type to audio

      ffmpeg(fileStream)
        .inputFormat('mp3') // Input format (use file type accordingly)
        .audioFilter(`volume=${volumeLevel}`)
        .audioCodec('libmp3lame') // Ensure the output is in mp3 format
        .format('mp3') // Output format
        .pipe(res, { end: true }) // Pipe the output directly to the response

    } catch (error) {
      console.error('Error processing audio:', error);
      res.status(500).send('Error processing audio file');
    }
  }




  @Post('audio-speed')
  @UseInterceptors(FileInterceptor('file'))
  async changeAudioSpeed(
    @UploadedFile() file: Express.Multer.File,
    @Body('speed') speed: string,
    @Res() res: Response,
  ) {
    const numericSpeed = parseFloat(speed);
    if (!file || isNaN(numericSpeed) || numericSpeed <= 0) {
      throw new BadRequestException('Invalid file or speed');
    }

    const inputPath = path.join(tmpdir(), `${randomUUID()}-${file.originalname}`);
    const outputPath = path.join(tmpdir(), `${randomUUID()}-output.mp3`);

    // Write uploaded file buffer to disk
    await new Promise<void>((resolve, reject) => {
      const stream = fs.createWriteStream(inputPath);
      stream.write(file.buffer);
      stream.end();
      stream.on('finish', resolve);
      stream.on('error', reject);
    });

    // Build atempo filter chain
    const filters: string[] = [];
    let remainingSpeed = numericSpeed;
    while (remainingSpeed < 0.5) {
      filters.push('atempo=0.5');
      remainingSpeed /= 0.5;
    }
    while (remainingSpeed > 2.0) {
      filters.push('atempo=2.0');
      remainingSpeed /= 2.0;
    }
    if (remainingSpeed >= 0.5 && remainingSpeed <= 2.0) {
      filters.push(`atempo=${remainingSpeed.toFixed(2)}`);
    }

    if (!filters.length) {
      throw new BadRequestException('Speed must be between 0.25 and 4.0');
    }

    // Process with FFmpeg
    await new Promise<void>((resolve, reject) => {
      ffmpeg(inputPath)
        .audioFilters(filters)
        .outputOptions('-y') // overwrite if needed
        .on('end', () => resolve())
        .on('error', (e) => reject(e))
        .save(outputPath);
    });

    // Read processed file
    const outputBuffer = fs.readFileSync(outputPath);

    // Clean up
    if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
    if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);

    // Send response
    res.set({
      'Content-Type': file.mimetype,
      'Content-Disposition': `attachment; filename="speed-${numericSpeed}x-${file.originalname}"`,
    });
    res.send(outputBuffer);
  }

}