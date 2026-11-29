#import <AppKit/AppKit.h>
#include <stdio.h>
#include <string.h>

static NSString *encodedIcon(NSString *path) {
    if (!path) return @"";
    NSImage *icon = [[NSWorkspace sharedWorkspace] iconForFile:path];
    if (!icon) return @"";

    const NSInteger size = 96;
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc]
        initWithBitmapDataPlanes:NULL
                      pixelsWide:size
                      pixelsHigh:size
                   bitsPerSample:8
                 samplesPerPixel:4
                        hasAlpha:YES
                        isPlanar:NO
                  colorSpaceName:NSDeviceRGBColorSpace
                     bytesPerRow:0
                    bitsPerPixel:0];
    if (!bitmap.bitmapData) return @"";
    memset(bitmap.bitmapData, 0, bitmap.bytesPerRow * size);

    NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    if (!context) return @"";
    [NSGraphicsContext saveGraphicsState];
    [NSGraphicsContext setCurrentContext:context];
    context.imageInterpolation = NSImageInterpolationHigh;
    [icon drawInRect:NSMakeRect(0, 0, size, size)
           fromRect:NSZeroRect
          operation:NSCompositingOperationSourceOver
           fraction:1.0
     respectFlipped:NO
              hints:nil];
    [NSGraphicsContext restoreGraphicsState];

    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    return [png base64EncodedStringWithOptions:0] ?: @"";
}

int main(int argc, const char *argv[]) {
    for (int i = 1; i < argc; i++) {
        @autoreleasepool {
            NSString *path = [[NSFileManager defaultManager]
                stringWithFileSystemRepresentation:argv[i] length:strlen(argv[i])];
            puts(encodedIcon(path).UTF8String);
        }
    }
    return 0;
}
