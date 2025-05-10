import { Injectable } from '@nestjs/common';
import ffmpeg from 'fluent-ffmpeg';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { exec } from 'child_process';

@Injectable()
export class MediaService {

  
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
