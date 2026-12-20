import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';

/// 選好的收據照片（base64＋格式），送後端讀金額。
typedef ReceiptImage = ({String base64, String mimeType});

/// 太大的照片 Claude 收不下（一張上限 5MB），超過就縮小。
const _maxBytes = 3500000;

String receiptMimeType(String fileName) {
  final lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

/// 拍收據（2026-12-20）：平板可以拍照或從相簿選，電腦從檔案選。取消回 null。
Future<ReceiptImage?> pickReceiptImage(BuildContext context) async {
  var source = ImageSource.gallery;
  if (Platform.isAndroid || Platform.isIOS) {
    final chosen = await showModalBottomSheet<ImageSource>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('拍照'),
              onTap: () => Navigator.of(context).pop(ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('從相簿選'),
              onTap: () => Navigator.of(context).pop(ImageSource.gallery),
            ),
          ],
        ),
      ),
    );
    if (chosen == null) return null;
    source = chosen;
  }
  final file = await ImagePicker().pickImage(source: source, maxWidth: 1600, imageQuality: 80);
  if (file == null) return null;
  var bytes = await file.readAsBytes();
  var mimeType = receiptMimeType(file.name);
  // 電腦版選檔案不會自動縮，太大自己縮。
  if (bytes.length > _maxBytes) {
    bytes = await _shrink(bytes);
    mimeType = 'image/png';
  }
  return (base64: base64Encode(bytes), mimeType: mimeType);
}

Future<Uint8List> _shrink(Uint8List bytes) async {
  final codec = await ui.instantiateImageCodec(bytes, targetWidth: 1400);
  final frame = await codec.getNextFrame();
  final data = await frame.image.toByteData(format: ui.ImageByteFormat.png);
  frame.image.dispose();
  return data!.buffer.asUint8List();
}
