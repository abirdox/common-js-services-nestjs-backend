import { Injectable } from '@nestjs/common';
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

@Injectable()
export class MediaService {
  create(createMediaDto: CreateMediaDto) {
    return 'This action adds a new media';
  }

  findAll() {
    return `This action returns all media`;
  }

  findOne(id: number) {
    return `This action returns a #${id} media`;
  }

  update(id: number, updateMediaDto: UpdateMediaDto) {
    return `This action updates a #${id} media`;
  }

  remove(id: number) {
    return `This action removes a #${id} media`;
  }

  createAudioFromVideo = (videoPath: string): Promise<string> => {
    const audioPath = path.join('uploads', `${uuidv4()}.mp3`);

    return new Promise((resolve, reject) => {
      ffmpeg(videoPath)
        .noVideo()
        .audioCodec('libmp3lame')
        .format('mp3')
        .on('end', () => resolve(audioPath))
        .on('error', reject)
        .save(audioPath);
    });
  };

  // async trimAudio(inputFilePath: string, outputFilePath: string, startTime: number, endTime: number): Promise<string> {
  //   return new Promise((resolve, reject) => {
  //     ffmpeg(inputFilePath)
  //       .setStartTime(startTime)
  //       .setDuration(endTime - startTime)
  //       .output(outputFilePath)
  //       .on('end', () => {
  //         // Audio trimmed successfully, return the URL
  //         resolve(outputFilePath);
  //       })
  //       .on('error', (err) => {
  //         console.error('Error trimming audio:', err);
  //         reject(err);
  //       })
  //       .run();
  //   });
  // }

  async trimAudio(file: Express.Multer.File, startTime: number, endTime: number): Promise<Buffer> {
    const inputFilePath = path.join(__dirname, 'uploads', file.filename);  // Path to the uploaded file
    const outputFilePath = path.join(__dirname, 'uploads', `trimmed_${file.filename}`);

    try {
      // Execute audio trimming (using ffmpeg, for example)
      const command = `ffmpeg -i ${inputFilePath} -ss ${startTime} -to ${endTime} -c copy ${outputFilePath}`;
      await this.executeCommand(command);

      // Read the trimmed file as a Buffer
      const trimmedAudio = fs.readFileSync(outputFilePath);

      // Optionally delete the temporary file after processing
      fs.unlinkSync(inputFilePath);
      fs.unlinkSync(outputFilePath);

      return trimmedAudio;
    } catch (error) {
      console.error('Error trimming audio:', error);
      throw new Error('Audio trimming failed');
    }
  }

  private executeCommand(command: string): Promise<void> {
    return new Promise((resolve, reject) => {
      exec(command, (err, stdout, stderr) => {
        if (err) {
          reject(stderr);
        }
        resolve();
      });
    });
  }

}
