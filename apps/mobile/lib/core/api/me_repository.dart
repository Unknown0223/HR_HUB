import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../api/api_client.dart';

final meRepositoryProvider = Provider<MeRepository>((ref) {
  return MeRepository(ref.read(apiClientProvider));
});

class MeRepository {
  MeRepository(this._api);
  final ApiClient _api;

  Future<Map<String, dynamic>> today() => _api.get('/me/attendance/today');

  Future<Map<String, dynamic>> marks({String? from, String? to}) => _api.get(
    '/me/marks',
    query: {if (from != null) 'from': from, if (to != null) 'to': to},
  );

  Future<Map<String, dynamic>> requests() => _api.get('/me/requests');

  /// `{hiredAt, totalDays, duration, stage, stageProgress, next, nextAnniversary, timeline}`;
  /// `{hiredAt: null}` when HR has not set the hire date.
  Future<Map<String, dynamic>> myTenure() => _api.get('/me/tenure');

  Future<List<dynamic>> absenceTypes() async {
    final data = await _api.getDynamic('/me/absence-types');
    if (data is List) return data;
    return [];
  }

  Future<Map<String, dynamic>> createAbsence({
    required String absenceTypeId,
    required String startDate,
    required String endDate,
    String? startTime,
    String? endTime,
    String? note,
  }) => _api.post(
    '/me/absences',
    data: {
      'absenceTypeId': absenceTypeId,
      'startDate': startDate,
      'endDate': endDate,
      if (startTime != null) 'startTime': startTime,
      if (endTime != null) 'endTime': endTime,
      if (note != null && note.isNotEmpty) 'note': note,
    },
  );

  Future<Map<String, dynamic>> inbox() => _api.get('/me/inbox');

  Future<Map<String, dynamic>> reviewAbsence(String id, String status) =>
      _api.patch('/me/inbox/absences/$id', data: {'status': status});

  Future<Map<String, dynamic>> reviewRequest(
    String id,
    String status, {
    String? reviewNote,
  }) => _api.patch(
    '/me/inbox/requests/$id',
    data: {'status': status, if (reviewNote != null) 'reviewNote': reviewNote},
  );

  /// `{configured, inside, commentRequired, distanceM, radiusM, locationName}`
  Future<Map<String, dynamic>> checkGps({
    required double latitude,
    required double longitude,
  }) => _api.post(
    '/me/punches/gps/check',
    data: {'latitude': latitude, 'longitude': longitude},
  );

  Future<Map<String, dynamic>> punchVideoToday() => _api.get('/me/punch-video');

  Future<Map<String, dynamic>> punchVideo({
    required String direction,
    required double latitude,
    required double longitude,
    required double accuracy,
    required int durationSec,
    required String captureMode,
    required String frontPath,
    String? backPath,
    int? spokenCode,
    String? comment,
  }) {
    final form = FormData.fromMap({
      'direction': direction,
      'latitude': latitude,
      'longitude': longitude,
      'accuracy': accuracy,
      'durationSec': durationSec,
      'captureMode': captureMode,
      if (spokenCode != null) 'spokenCode': spokenCode,
      if (comment != null && comment.trim().isNotEmpty) 'comment': comment.trim(),
      'front': MultipartFile.fromFileSync(frontPath, filename: 'front.mp4'),
      if (backPath != null) 'back': MultipartFile.fromFileSync(backPath, filename: 'back.mp4'),
    });
    return _api.postForm('/me/punch-video', form);
  }

  /// Phone punch: explicit IN/OUT, composite photo report, liveness steps.
  Future<Map<String, dynamic>> punchMobile({
    required String direction,
    required double latitude,
    required double longitude,
    required double accuracy,
    required String photoBase64,
    required List<String> livenessSteps,
    required int livenessDurationMs,
    required Map<String, dynamic> integrity,
    String? selfieBase64,
    String? comment,
  }) => _api.post(
    '/me/punches/mobile',
    data: {
      'direction': direction,
      'latitude': latitude,
      'longitude': longitude,
      'accuracy': accuracy,
      'photoBase64': photoBase64,
      if (selfieBase64 != null) 'selfieBase64': selfieBase64,
      'liveness': {
        'passed': true,
        'steps': livenessSteps,
        'durationMs': livenessDurationMs,
      },
      'integrity': integrity,
      if (comment != null && comment.trim().isNotEmpty)
        'comment': comment.trim(),
    },
  );

  /// `{available, embedding?, threshold, model, reason?}` — own profile photo only.
  Future<Map<String, dynamic>> faceReference() => _api.get('/me/face/reference');

  /// Server re-check of a selfie the phone rejected: `{status, message?}`.
  Future<Map<String, dynamic>> verifyFace({
    required String direction,
    required String selfieBase64,
  }) => _api.post(
    '/me/face/verify',
    data: {'direction': direction, 'selfieBase64': selfieBase64},
  );

  /// `{ok, blocked, message}` — message is the warning to show the employee.
  Future<Map<String, dynamic>> reportMockLocation({
    required Map<String, dynamic> integrity,
    double? latitude,
    double? longitude,
  }) => _api.post(
    '/me/security/mock-location',
    data: {
      'integrity': integrity,
      if (latitude != null) 'latitude': latitude,
      if (longitude != null) 'longitude': longitude,
    },
  );

  /// Prefer versioned mobile facade for tabel (days + marks + summary).
  Future<Map<String, dynamic>> tabel({int? year, int? month}) => _api.get(
    '/mobile/v1/attendance/tabel',
    query: {
      if (year != null) 'year': '$year',
      if (month != null) 'month': '$month',
    },
  );

  Future<Map<String, dynamic>> calendar({int? year, int? month}) => _api.get(
    '/mobile/v1/attendance/calendar',
    query: {
      if (year != null) 'year': '$year',
      if (month != null) 'month': '$month',
    },
  );

  Future<List<dynamic>> notifications({bool unreadOnly = false}) async {
    final data = await _api.getDynamic(
      '/me/notifications',
      query: unreadOnly ? {'unreadOnly': 'true'} : null,
    );
    if (data is List) return data;
    return [];
  }

  Future<void> markNotificationRead(String id) =>
      _api.patch('/me/notifications/$id/read');

  Future<void> markAllNotificationsRead() =>
      _api.patch('/me/notifications/read-all');

  /// `{period, totals: {accrued, withheld, advances, due}, accruals, withholdings, periodAdvances, baseSalary}`
  Future<Map<String, dynamic>> payrollSummary({int? year, int? month}) =>
      _api.get(
        '/me/payroll/summary',
        query: {
          if (year != null) 'year': '$year',
          if (month != null) 'month': '$month',
        },
      );

  /// `{limit: {id, name, maxAmount, reason, scope} | null, requests: [...]}`
  Future<Map<String, dynamic>> advances() => _api.get('/me/advances');

  Future<Map<String, dynamic>> createAdvance({
    required num amount,
    String? comment,
  }) => _api.post(
    '/me/advances',
    data: {
      'amount': amount,
      if (comment != null && comment.trim().isNotEmpty)
        'comment': comment.trim(),
    },
  );

  Future<Map<String, dynamic>> cancelAdvance(String id) =>
      _api.post('/me/advances/$id/cancel');

  /// Own HR card: personal data, contacts, work info, ids and documents.
  Future<Map<String, dynamic>> details() => _api.get('/me/details');

  Future<List<dynamic>> news() async {
    final data = await _api.getDynamic('/news');
    return data is List ? data : [];
  }

  Future<List<dynamic>> birthdays() async {
    final data = await _api.getDynamic('/news/birthdays');
    return data is List ? data : [];
  }

  /// Own suggestions / complaints, newest activity first.
  Future<List<dynamic>> myFeedback() async {
    final data = await _api.getDynamic('/me/feedback');
    return data is List ? data : [];
  }

  /// `{unread}` — HR replies the employee has not opened yet.
  Future<Map<String, dynamic>> feedbackUnread() =>
      _api.get('/me/feedback/unread');

  Future<Map<String, dynamic>> createFeedback({
    required String type,
    required String body,
    String? subject,
    bool anonymous = false,
  }) => _api.post(
    '/me/feedback?channel=app',
    data: {
      'type': type,
      'body': body,
      if (subject != null && subject.trim().isNotEmpty)
        'subject': subject.trim(),
      'anonymous': anonymous,
    },
  );

  /// Thread without HR internal notes: `{..., canRate, messages: [...]}`.
  Future<Map<String, dynamic>> feedback(String id) =>
      _api.get('/me/feedback/$id');

  Future<Map<String, dynamic>> replyFeedback(String id, String body) =>
      _api.post('/me/feedback/$id/messages?channel=app', data: {'body': body});

  Future<Map<String, dynamic>> rateFeedback(String id, int rating) =>
      _api.post('/me/feedback/$id/rating', data: {'rating': rating});

  /// HR mailings addressed to this employee.
  Future<List<dynamic>> myBroadcasts() async {
    final data = await _api.getDynamic('/me/broadcasts');
    return data is List ? data : [];
  }

  Future<void> markBroadcastsRead(List<String> ids) =>
      _api.post('/me/broadcasts/read', data: {'ids': ids});

  Future<Map<String, dynamic>> ackBroadcast(String id) =>
      _api.post('/me/broadcasts/$id/ack');
}
